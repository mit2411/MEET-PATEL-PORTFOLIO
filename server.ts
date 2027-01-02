import 'dotenv/config';
import crypto from 'crypto';
import dns from 'dns/promises';
import express, { type Request } from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensurePortfolioSchema, isDatabaseConfigured } from './src/db/index.ts';
import {
  cancelOwnBooking,
  confirmBooking,
  createBooking,
  createContactMessage,
  createInitialPortalPassword,
  createPaymentRecord,
  declineBooking,
  getAllBookings,
  getAllMessages,
  getAllPayments,
  getAllUsers,
  getBookedSlotsByDate,
  getOrCreateUser,
  getPaymentByConfirmToken,
  getPaymentByInvoiceAndEmail,
  getPaymentByInvoiceAndToken,
  getPortalAccessRecord,
  getSiteSetting,
  getUserBookings,
  getUserPayments,
  markConfirmationEmailSent,
  markMessageStatus,
  updatePaymentStatusById,
  updatePaymentStatusByToken,
  upsertPortalPassword,
  upsertSiteSetting,
} from './src/db/queries.ts';
import {
  formatCurrencyAmount,
  renderOfficialInvoicePage,
  renderWhatsappConfirmPage,
  sanitizeHttpUrl,
  sanitizeWhatsappDigits,
} from './src/lib/invoice-html.ts';
import { generateOfficialInvoicePdf } from './src/lib/invoice-pdf.ts';
import {
  isAdminEmail,
  optionalAuth,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from './src/middleware/auth.ts';
import {
  hashPortalPassword,
  issuePortalToken,
  requireDbPortalToken,
  verifyEnvPortalPassword,
  verifyPortalPassword,
} from './src/lib/portal-auth.ts';
import {
  ai,
  PORTFOLIO_SYSTEM_INSTRUCTION,
  STANDARD_TIME_SLOTS,
} from './src/lib/gemini.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = process.env.VERCEL ? process.cwd() : __dirname;

// Build browser Firebase Auth module dynamically in local/AI Studio dev only (when source file exists)
const clientAuthEntry = path.join(ROOT_DIR, 'src/client/firebase-client.ts');
if (!process.env.VERCEL && fs.existsSync(clientAuthEntry)) {
  try {
    const esbuild = await import('esbuild');
    esbuild.buildSync({
      entryPoints: [clientAuthEntry],
      bundle: true,
      outfile: path.join(ROOT_DIR, 'public/firebase-client.js'),
      format: 'esm',
      platform: 'browser',
      minify: true,
    });
  } catch (err) {
    console.error('Failed to bundle client auth module:', err);
  }
}

const app = express();
const PORT = 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '128kb' }));
app.use(express.urlencoded({ extended: false, limit: '32kb' }));

app.use('/api', (req, res, next) => {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-DB-Portal-Token');
    res.sendStatus(204);
    return;
  }
  next();
});

// Health diagnostics endpoint (non-sensitive configuration check for AI Studio & Vercel)
app.get('/api/health', async (_req, res) => {
  const dbConfigured = isDatabaseConfigured();
  let dbConnected = false;
  let dbError = '';
  if (dbConfigured) {
    try {
      await ensurePortfolioSchema();
      dbConnected = true;
    } catch (err) {
      dbError = err instanceof Error ? err.message : 'Database connection error';
    }
  } else {
    dbError = 'Missing SQL_HOST/SQL_USER/SQL_PASSWORD/SQL_DB_NAME or DATABASE_URL';
  }
  const wa = dbConnected ? await getEffectiveWhatsappNumber().catch(() => ({ number: '', source: 'unset' as const })) : { number: '', source: 'unset' as const };
  res.status(dbConnected ? 200 : 503).json({
    ok: dbConnected,
    databaseConfigured: dbConfigured,
    databaseConnected: dbConnected,
    databaseError: dbError || undefined,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    dbPortalConfigured: Boolean(process.env.DB_PORTAL_PASSWORD),
    whatsappConfigured: Boolean(wa.number),
    whatsappSource: wa.source,
    vercel: Boolean(process.env.VERCEL),
  });
});

// Ensure tables exist lazily on DB-backed API and invoice routes
app.use(['/api', '/invoice'], async (req, res, next) => {
  if (req.path === '/health' || req.path === '/ai/status' || req.path === '/payments/config') {
    next();
    return;
  }
  try {
    await ensurePortfolioSchema();
    next();
  } catch (error) {
    const msg =
      error instanceof Error
        ? error.message
        : 'Database unavailable. Check SQL_HOST / DATABASE_URL environment variables.';
    res.status(503).json({ error: msg });
  }
});

function getRequestBaseUrl(req: Request): string {
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto =
    typeof protoHeader === 'string' && protoHeader
      ? protoHeader.split(',')[0].trim()
      : req.protocol || 'https';
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const host = typeof hostHeader === 'string' ? hostHeader.split(',')[0].trim() : 'localhost:3000';
  return `${proto}://${host}`;
}

async function getEffectiveWhatsappNumber(): Promise<{
  number: string;
  source: 'env' | 'database' | 'unset';
}> {
  if (process.env.WHATSAPP_NUMBER) {
    const clean = sanitizeWhatsappDigits(process.env.WHATSAPP_NUMBER);
    if (clean.length >= 10) return { number: clean, source: 'env' };
  }
  const dbVal = await getSiteSetting('whatsapp_number');
  const cleanDb = sanitizeWhatsappDigits(dbVal);
  if (cleanDb.length >= 10) return { number: cleanDb, source: 'database' };
  return { number: '', source: 'unset' };
}

// Health / auth profile sync
app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const displayName = (req.user!.name as string | undefined) ?? '';
    const photoUrl = (req.user!.picture as string | undefined) ?? '';
    const dbUser = await getOrCreateUser(uid, email, displayName, photoUrl);
    res.json({
      user: {
        ...dbUser,
        isAdmin: isAdminEmail(email),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load profile.';
    res.status(500).json({ error: message });
  }
});

// Public availability check (zero PII exposed)
app.get('/api/bookings/availability', async (req, res) => {
  try {
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: 'Valid YYYY-MM-DD date parameter is required.' });
      return;
    }
    const slots = await getBookedSlotsByDate(date);
    res.json({
      date,
      confirmedTimes: slots.filter((s) => s.status === 'confirmed').map((s) => s.appointmentTime),
      pendingTimes: slots.filter((s) => s.status === 'pending').map((s) => s.appointmentTime),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to check availability.';
    res.status(500).json({ error: message });
  }
});

// Authenticated bookings listing (Admin sees all; User sees own)
app.get('/api/bookings', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const displayName = (req.user!.name as string | undefined) ?? '';
    const photoUrl = (req.user!.picture as string | undefined) ?? '';
    const dbUser = await getOrCreateUser(uid, email, displayName, photoUrl);

    if (isAdminEmail(email)) {
      const all = await getAllBookings();
      res.json({ bookings: all, isAdmin: true });
      return;
    }

    const mine = await getUserBookings(dbUser.id, email);
    res.json({ bookings: mine, isAdmin: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to fetch bookings.';
    res.status(500).json({ error: message });
  }
});

// Submit a new booking request (always starts as 'pending'; email sent only when admin confirms)
app.post('/api/bookings', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const {
      name,
      email,
      phone = '',
      meetingType,
      appointmentDate,
      appointmentTime,
      agenda,
    } = req.body ?? {};

    const cleanName = typeof name === 'string' ? name.trim().slice(0, 120) : '';
    const cleanEmail = typeof email === 'string' ? email.trim().slice(0, 160) : '';
    const cleanPhone = typeof phone === 'string' ? phone.trim().slice(0, 40) : '';
    const cleanType = typeof meetingType === 'string' ? meetingType.trim().slice(0, 80) : '';
    const cleanDate = typeof appointmentDate === 'string' ? appointmentDate.trim() : '';
    const cleanTime = typeof appointmentTime === 'string' ? appointmentTime.trim().slice(0, 30) : '';
    const cleanAgenda = typeof agenda === 'string' ? agenda.trim().slice(0, 1500) : '';

    if (
      !cleanName ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
      !cleanType ||
      !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) ||
      !cleanTime ||
      !cleanAgenda
    ) {
      res.status(400).json({ error: 'Please complete all required booking fields accurately.' });
      return;
    }

    let userId: number | null = null;
    if (req.user) {
      const dbUser = await getOrCreateUser(
        req.user.uid,
        req.user.email ?? cleanEmail,
        (req.user.name as string | undefined) ?? cleanName,
        (req.user.picture as string | undefined) ?? '',
      );
      userId = dbUser.id;
    }

    const result = await createBooking({
      userId,
      clientName: cleanName,
      clientEmail: cleanEmail,
      phone: cleanPhone,
      meetingType: cleanType,
      appointmentDate: cleanDate,
      appointmentTime: cleanTime,
      agenda: cleanAgenda,
    });

    if (result.conflict) {
      res.status(409).json({
        error: 'This time slot is already confirmed. Please pick another time.',
      });
      return;
    }

    res.status(201).json({ booking: result.booking });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to save booking.';
    res.status(500).json({ error: message });
  }
});

// Admin confirms booking -> client receives confirmation email
app.patch('/api/bookings/:id/confirm', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid booking ID.' });
      return;
    }
    const adminNote =
      typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 500) : '';
    const updated = await confirmBooking(id, adminNote);
    if (!updated) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    res.json({ booking: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to confirm booking.';
    res.status(500).json({ error: message });
  }
});

// Record that confirmation email was dispatched via EmailJS
app.patch(
  '/api/bookings/:id/email-status',
  requireAuth,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid booking ID.' });
        return;
      }
      const updated = await markConfirmationEmailSent(id);
      if (!updated) {
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }
      res.json({ booking: updated });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to update email status.';
      res.status(500).json({ error: message });
    }
  },
);

// Admin declines booking
app.patch('/api/bookings/:id/decline', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid booking ID.' });
      return;
    }
    const adminNote =
      typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 500) : '';
    const updated = await declineBooking(id, adminNote);
    if (!updated) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    res.json({ booking: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to decline booking.';
    res.status(500).json({ error: message });
  }
});

// Authenticated user cancels their own booking
app.patch('/api/bookings/:id/cancel', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid booking ID.' });
      return;
    }
    const email = req.user!.email ?? '';
    const dbUser = await getOrCreateUser(
      req.user!.uid,
      email,
      (req.user!.name as string | undefined) ?? '',
      (req.user!.picture as string | undefined) ?? '',
    );
    const updated = await cancelOwnBooking(id, dbUser.id, email);
    if (!updated) {
      res.status(404).json({ error: 'Booking not found or access denied.' });
      return;
    }
    res.json({ booking: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to cancel booking.';
    res.status(500).json({ error: message });
  }
});

// Contact messages
app.post('/api/messages', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const { name, email, subject, message } = req.body ?? {};
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 120) : '';
    const cleanEmail = typeof email === 'string' ? email.trim().slice(0, 160) : '';
    const cleanSubject = typeof subject === 'string' ? subject.trim().slice(0, 200) : '';
    const cleanBody = typeof message === 'string' ? message.trim().slice(0, 2500) : '';

    if (
      !cleanName ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
      !cleanSubject ||
      !cleanBody
    ) {
      res.status(400).json({ error: 'Please fill out all message fields accurately.' });
      return;
    }

    let userId: number | null = null;
    if (req.user) {
      const dbUser = await getOrCreateUser(
        req.user.uid,
        req.user.email ?? cleanEmail,
        (req.user.name as string | undefined) ?? cleanName,
        (req.user.picture as string | undefined) ?? '',
      );
      userId = dbUser.id;
    }

    const saved = await createContactMessage({
      userId,
      senderName: cleanName,
      senderEmail: cleanEmail,
      subject: cleanSubject,
      body: cleanBody,
    });

    res.status(201).json({ message: saved });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to store message.';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/messages', requireAuth, requireAdmin, async (_req: AuthRequest, res) => {
  try {
    const list = await getAllMessages();
    res.json({ messages: list });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to load messages.';
    res.status(500).json({ error: msg });
  }
});

app.patch(
  '/api/messages/:id/status',
  requireAuth,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid message ID.' });
        return;
      }
      const nextStatus = req.body?.status === 'read' ? 'read' : 'unread';
      const updated = await markMessageStatus(id, nextStatus);
      if (!updated) {
        res.status(404).json({ error: 'Message not found.' });
        return;
      }
      res.json({ message: updated });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to update message status.';
      res.status(500).json({ error: msg });
    }
  },
);

// =========================================================
// DATABASE PORTAL ACCESS (PROTECTED BY DEDICATED DB PASSWORD ONLY)
// =========================================================
app.get('/api/admin/database/status', async (_req, res) => {
  try {
    const envConfigured = Boolean(process.env.DB_PORTAL_PASSWORD);
    const record = await getPortalAccessRecord();
    res.json({
      envConfigured,
      dbConfigured: Boolean(record?.passwordHash),
      configured: envConfigured || Boolean(record?.passwordHash),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to check portal status.';
    res.status(500).json({ error: msg });
  }
});

// First-time atomic password claim stored in meet_portfolio.mp_portfolio_portal_access
app.post('/api/admin/database/setup', async (req, res) => {
  try {
    if (process.env.DB_PORTAL_PASSWORD) {
      res.status(409).json({
        error: 'Database portal password is already configured via environment settings.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Choose a database password between 6 and 128 characters.' });
      return;
    }

    const hash = hashPortalPassword(password);
    const claimed = await createInitialPortalPassword(hash);
    if (!claimed) {
      res.status(409).json({
        error: 'Database password is already set in Cloud SQL. Please unlock with your password.',
      });
      return;
    }

    const token = issuePortalToken();
    res.status(201).json({
      token,
      message: 'Database password saved to Cloud SQL and portal unlocked.',
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to initialize database password.';
    res.status(500).json({ error: msg });
  }
});

// Unlock Database Portal strictly using DB password (independent of any user login)
app.post('/api/admin/database/unlock', async (req, res) => {
  try {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ error: 'Please enter the database password.' });
      return;
    }

    const envPasscode = process.env.DB_PORTAL_PASSWORD;
    if (envPasscode) {
      if (!verifyEnvPortalPassword(password, envPasscode)) {
        res.status(401).json({ error: 'Incorrect database password.' });
        return;
      }
      res.json({ token: issuePortalToken() });
      return;
    }

    const record = await getPortalAccessRecord();
    if (!record || !record.passwordHash) {
      res.status(428).json({
        error: 'No database password has been set yet. Create your database password first.',
      });
      return;
    }

    const check = verifyPortalPassword(password, record.passwordHash);
    if (!check.valid) {
      res.status(401).json({ error: 'Incorrect database password.' });
      return;
    }

    if (check.needsRehash) {
      await upsertPortalPassword(hashPortalPassword(password));
    }

    res.json({ token: issuePortalToken() });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to verify database password.';
    res.status(500).json({ error: msg });
  }
});

// Rotate database password while unlocked
app.post('/api/admin/database/password', requireDbPortalToken, async (req, res) => {
  try {
    if (process.env.DB_PORTAL_PASSWORD) {
      res.status(400).json({
        error: 'Password is managed via Settings > Secrets (DB_PORTAL_PASSWORD).',
      });
      return;
    }

    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
      return;
    }

    const record = await getPortalAccessRecord();
    if (!record || !verifyPortalPassword(currentPassword, record.passwordHash).valid) {
      res.status(401).json({ error: 'Current database password is incorrect.' });
      return;
    }

    await upsertPortalPassword(hashPortalPassword(newPassword));
    res.json({ message: 'Database portal password updated in Cloud SQL.' });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to update database password.';
    res.status(500).json({ error: msg });
  }
});

// Full Database Portal snapshot (Protected exclusively by DB Password Token)
app.get('/api/admin/database', requireDbPortalToken, async (_req, res) => {
  try {
    const [allUsers, allBookings, allMessages, allPayments, waConfig] = await Promise.all([
      getAllUsers(),
      getAllBookings(),
      getAllMessages(),
      getAllPayments(),
      getEffectiveWhatsappNumber(),
    ]);

    const confirmedInr = allPayments
      .filter((p) => p.status === 'confirmed' && p.currency === 'INR')
      .reduce((sum, p) => sum + p.amount, 0);
    const confirmedUsd = allPayments
      .filter((p) => p.status === 'confirmed' && p.currency === 'USD')
      .reduce((sum, p) => sum + p.amount, 0);

    res.json({
      schema: 'meet_portfolio',
      envManagedPassword: Boolean(process.env.DB_PORTAL_PASSWORD),
      whatsappNumber: waConfig.number,
      whatsappSource: waConfig.source,
      tables: {
        users: allUsers,
        bookings: allBookings,
        messages: allMessages,
        payments: allPayments,
      },
      stats: {
        usersCount: allUsers.length,
        bookingsCount: allBookings.length,
        pendingCount: allBookings.filter((b) => b.status === 'pending').length,
        confirmedCount: allBookings.filter((b) => b.status === 'confirmed').length,
        declinedCount: allBookings.filter((b) => b.status === 'declined').length,
        messagesCount: allMessages.length,
        unreadMessagesCount: allMessages.filter((m) => m.status === 'unread').length,
        paymentsCount: allPayments.length,
        pendingPaymentsCount: allPayments.filter((p) => p.status === 'pending').length,
        confirmedPaymentsCount: allPayments.filter((p) => p.status === 'confirmed').length,
        confirmedInr,
        confirmedUsd,
      },
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to inspect database.';
    res.status(500).json({ error: msg });
  }
});

app.post('/api/admin/database/settings/whatsapp', requireDbPortalToken, async (req, res) => {
  try {
    if (process.env.WHATSAPP_NUMBER) {
      res.status(409).json({
        error: 'WhatsApp number is currently overridden by WHATSAPP_NUMBER secret.',
      });
      return;
    }
    const raw = typeof req.body?.whatsappNumber === 'string' ? req.body.whatsappNumber : '';
    const digits = sanitizeWhatsappDigits(raw);
    if (digits.length < 10 || digits.length > 15) {
      res.status(400).json({
        error: 'Enter a valid WhatsApp number with country code (e.g., 919876543210).',
      });
      return;
    }
    await upsertSiteSetting('whatsapp_number', digits);
    res.json({ whatsappNumber: digits, message: 'WhatsApp notification number saved.' });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to save WhatsApp number.';
    res.status(500).json({ error: msg });
  }
});

app.patch('/api/admin/database/payments/:id/confirm', requireDbPortalToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid payment ID.' });
      return;
    }
    const adminNote =
      typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 300) : '';
    const updated = await updatePaymentStatusById(id, 'confirmed', adminNote);
    if (!updated) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }
    res.json({ payment: updated });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to confirm payment.';
    res.status(500).json({ error: msg });
  }
});

app.patch('/api/admin/database/payments/:id/decline', requireDbPortalToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid payment ID.' });
      return;
    }
    const adminNote =
      typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 300) : '';
    const updated = await updatePaymentStatusById(id, 'declined', adminNote);
    if (!updated) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }
    res.json({ payment: updated });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to decline payment.';
    res.status(500).json({ error: msg });
  }
});

app.patch('/api/admin/database/bookings/:id/confirm', requireDbPortalToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid booking ID.' });
      return;
    }
    const adminNote =
      typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 500) : '';
    const updated = await confirmBooking(id, adminNote);
    if (!updated) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    res.json({ booking: updated });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to confirm booking.';
    res.status(500).json({ error: msg });
  }
});

app.patch('/api/admin/database/bookings/:id/decline', requireDbPortalToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid booking ID.' });
      return;
    }
    const adminNote =
      typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 500) : '';
    const updated = await declineBooking(id, adminNote);
    if (!updated) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    res.json({ booking: updated });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to decline booking.';
    res.status(500).json({ error: msg });
  }
});

app.patch('/api/admin/database/bookings/:id/email-status', requireDbPortalToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid booking ID.' });
      return;
    }
    const updated = await markConfirmationEmailSent(id);
    if (!updated) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    res.json({ booking: updated });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to update email status.';
    res.status(500).json({ error: msg });
  }
});

app.patch('/api/admin/database/messages/:id/status', requireDbPortalToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid message ID.' });
      return;
    }
    const nextStatus = req.body?.status === 'read' ? 'read' : 'unread';
    const updated = await markMessageStatus(id, nextStatus);
    if (!updated) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    res.json({ message: updated });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to update message status.';
    res.status(500).json({ error: msg });
  }
});

// =========================================================
// WEBSITE DEVELOPMENT PAYMENTS, WHATSAPP CONFIRMATION & INSTANT INVOICES
// =========================================================
app.get('/api/payments/config', async (_req, res) => {
  try {
    const wa = await getEffectiveWhatsappNumber();
    res.json({
      upiId: 'mitpatel24112007@okhdfcbank',
      upiName: 'Patel Meet',
      paypalName: 'MEETKUMAR PRAMODKUMAR PATEL',
      whatsappConfigured: Boolean(wa.number),
      whatsappSource: wa.source,
    });
  } catch {
    res.json({
      upiId: 'mitpatel24112007@okhdfcbank',
      upiName: 'Patel Meet',
      paypalName: 'MEETKUMAR PRAMODKUMAR PATEL',
      whatsappConfigured: false,
      whatsappSource: 'unset',
    });
  }
});

app.get('/api/payments/my', requireAuth, async (req: AuthRequest, res) => {
  try {
    const email = req.user!.email ?? '';
    const dbUser = await getOrCreateUser(
      req.user!.uid,
      email,
      (req.user!.name as string | undefined) ?? '',
      (req.user!.picture as string | undefined) ?? '',
    );
    const list = await getUserPayments(dbUser.id, email);
    const sanitized = list.map((p) => ({
      ...p,
      receiptToken: p.status === 'confirmed' ? p.receiptToken : null,
    }));
    res.json({ payments: sanitized });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to fetch your payment invoices.';
    res.status(500).json({ error: msg });
  }
});

app.post('/api/payments', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const {
      clientName,
      clientEmail,
      clientPhone = '',
      projectTitle,
      websiteUrl = '',
      packageName,
      currency = 'INR',
      amount,
      paymentMethod = 'UPI',
      transactionRef,
      notes = '',
    } = req.body ?? {};

    const cleanName = typeof clientName === 'string' ? clientName.trim().slice(0, 120) : '';
    const cleanEmail = typeof clientEmail === 'string' ? clientEmail.trim().slice(0, 160) : '';
    const cleanPhone = typeof clientPhone === 'string' ? clientPhone.trim().slice(0, 30) : '';
    const cleanProject = typeof projectTitle === 'string' ? projectTitle.trim().slice(0, 160) : '';
    const cleanWebsiteUrl = sanitizeHttpUrl(websiteUrl);
    const cleanPackage =
      typeof packageName === 'string' && packageName.trim()
        ? packageName.trim().slice(0, 100)
        : 'Custom Website Service';
    const cleanCurrency = currency === 'USD' ? 'USD' : 'INR';
    const cleanMethod = paymentMethod === 'PayPal' ? 'PayPal' : 'UPI';
    const rawAmountNum = Number(String(amount ?? '').replace(/[,₹$\s]/g, ''));
    const numericAmount = Math.round(rawAmountNum);
    const cleanRef =
      typeof transactionRef === 'string' ? transactionRef.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    const cleanNotes = typeof notes === 'string' ? notes.trim().slice(0, 600) : '';

    if (typeof websiteUrl === 'string' && websiteUrl.trim() && !cleanWebsiteUrl) {
      res.status(400).json({ error: 'Please enter a valid website link (e.g., https://example.com).' });
      return;
    }

    if (!cleanName) {
      res.status(400).json({ error: 'Please enter your full or business name.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address to receive your invoice.' });
      return;
    }
    if (!cleanProject) {
      res.status(400).json({ error: 'Please enter your website or project name.' });
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount < 1 || numericAmount > 10000000) {
      res.status(400).json({ error: 'Please enter a valid payment amount (minimum 1).' });
      return;
    }
    if (!/^[a-zA-Z0-9\s._:/#+-]{3,80}$/.test(cleanRef)) {
      res.status(400).json({
        error: 'Please enter a valid UTR / UPI Ref / PayPal Transaction ID (at least 3 characters).',
      });
      return;
    }

    let userId: number | null = null;
    if (req.user) {
      try {
        const dbUser = await getOrCreateUser(
          req.user.uid,
          req.user.email ?? cleanEmail,
          (req.user.name as string | undefined) ?? cleanName,
          (req.user.picture as string | undefined) ?? '',
        );
        userId = dbUser.id;
      } catch (userErr) {
        console.error('Optional user sync during payment failed (proceeding as guest):', userErr);
      }
    }

    const year = new Date().getFullYear();
    const suffix = crypto.randomInt(1000, 9999);
    const invoiceNumber = `INV-${year}-${suffix}${crypto.randomInt(10, 99)}`;
    const confirmToken = crypto.randomBytes(24).toString('hex');
    const receiptToken = crypto.randomBytes(16).toString('hex');

    const result = await createPaymentRecord({
      userId,
      invoiceNumber,
      clientName: cleanName,
      clientEmail: cleanEmail,
      clientPhone: cleanPhone,
      projectTitle: cleanProject,
      websiteUrl: cleanWebsiteUrl,
      packageName: cleanPackage,
      currency: cleanCurrency,
      amount: numericAmount,
      paymentMethod: cleanMethod,
      transactionRef: cleanRef,
      notes: cleanNotes,
      confirmToken,
      receiptToken,
    });

    if (result.duplicate || !result.payment) {
      res.status(409).json({
        error: 'This Transaction / UTR Reference has already been submitted.',
      });
      return;
    }

    const baseUrl = getRequestBaseUrl(req);
    const confirmUrl = `${baseUrl}/api/payments/confirm-wa/${confirmToken}`;
    const invoiceUrl = `${baseUrl}/invoice/${result.payment.invoiceNumber}?t=${receiptToken}`;
    const formattedAmount = formatCurrencyAmount(numericAmount, cleanCurrency);

    const whatsappMessage = [
      `*New Website Payment Verification*`,
      `Invoice: ${result.payment.invoiceNumber}`,
      `Client: ${cleanName}`,
      `Email: ${cleanEmail}`,
      cleanPhone ? `Phone: ${cleanPhone}` : '',
      `Website / Project: ${cleanProject}`,
      cleanWebsiteUrl ? `Website Link: ${cleanWebsiteUrl}` : '',
      `Package: ${cleanPackage}`,
      `Amount Paid: ${formattedAmount} (${cleanMethod})`,
      `UTR / Txn ID: ${cleanRef}`,
      cleanNotes ? `Notes: ${cleanNotes}` : '',
      ``,
      `Confirm Payment & Issue Invoice:`,
      confirmUrl,
      ``,
      `Client Invoice Page:`,
      invoiceUrl,
    ]
      .filter(Boolean)
      .join('\n');

    const wa = await getEffectiveWhatsappNumber();
    const whatsappUrl = wa.number
      ? `https://wa.me/${wa.number}?text=${encodeURIComponent(whatsappMessage)}`
      : null;

    res.status(201).json({
      payment: {
        id: result.payment.id,
        invoiceNumber: result.payment.invoiceNumber,
        clientName: result.payment.clientName,
        clientEmail: result.payment.clientEmail,
        projectTitle: result.payment.projectTitle,
        websiteUrl: result.payment.websiteUrl,
        packageName: result.payment.packageName,
        currency: result.payment.currency,
        amount: result.payment.amount,
        paymentMethod: result.payment.paymentMethod,
        transactionRef: result.payment.transactionRef,
        status: result.payment.status,
        receiptToken: result.payment.receiptToken,
        createdAt: result.payment.createdAt,
      },
      invoiceUrl,
      whatsappMessage,
      whatsappUrl,
      whatsappConfigured: Boolean(wa.number),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to process payment record.';
    res.status(500).json({ error: msg });
  }
});

// Client self-service invoice lookup (returns embedded invoice URL when invoice # + email match)
app.post('/api/payments/lookup', async (req, res) => {
  try {
    const invoiceNumber =
      typeof req.body?.invoiceNumber === 'string' ? req.body.invoiceNumber.trim().toUpperCase() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';

    if (!/^INV-\d{4}-\d{4,8}$/.test(invoiceNumber) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid Invoice Number (e.g. INV-2027-123456) and billing email.' });
      return;
    }

    const payment = await getPaymentByInvoiceAndEmail(invoiceNumber, email);
    if (!payment) {
      res.status(404).json({ error: 'No matching invoice found for that Invoice Number and Email.' });
      return;
    }

    const isConfirmed = payment.status === 'confirmed';
    const baseUrl = getRequestBaseUrl(req);
    const invoiceUrl = isConfirmed
      ? `${baseUrl}/invoice/${payment.invoiceNumber}?t=${payment.receiptToken}`
      : null;
    res.json({
      invoiceNumber: payment.invoiceNumber,
      projectTitle: payment.projectTitle,
      websiteUrl: payment.websiteUrl,
      packageName: payment.packageName,
      currency: payment.currency,
      amount: payment.amount,
      paymentMethod: payment.paymentMethod,
      transactionRef: payment.transactionRef,
      status: payment.status,
      adminNote: payment.adminNote,
      receiptToken: isConfirmed ? payment.receiptToken : null,
      invoiceUrl,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to look up invoice.';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/payments/status/:invoiceNumber', async (req, res) => {
  try {
    const invoiceNumber = typeof req.params.invoiceNumber === 'string' ? req.params.invoiceNumber.trim() : '';
    const receiptToken = typeof req.query.t === 'string' ? req.query.t.trim() : '';
    if (!/^INV-\d{4}-\d{4,8}$/.test(invoiceNumber) || !/^[a-f0-9]{16,64}$/.test(receiptToken)) {
      res.status(400).json({ error: 'Invalid invoice reference.' });
      return;
    }
    const payment = await getPaymentByInvoiceAndToken(invoiceNumber, receiptToken);
    if (!payment) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    res.json({
      invoiceNumber: payment.invoiceNumber,
      clientName: payment.clientName,
      clientEmail: payment.clientEmail,
      projectTitle: payment.projectTitle,
      websiteUrl: payment.websiteUrl,
      packageName: payment.packageName,
      currency: payment.currency,
      amount: payment.amount,
      paymentMethod: payment.paymentMethod,
      transactionRef: payment.transactionRef,
      status: payment.status,
      adminNote: payment.adminNote,
      confirmedAt: payment.confirmedAt,
      createdAt: payment.createdAt,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to check invoice status.';
    res.status(500).json({ error: msg });
  }
});

// WhatsApp 1-Tap Verification Page (GET is read-only to prevent WhatsApp link-preview auto-confirm!)
app.get('/api/payments/confirm-wa/:token', async (req, res) => {
  try {
    const token = typeof req.params.token === 'string' ? req.params.token.trim() : '';
    if (!/^[a-f0-9]{32,64}$/.test(token)) {
      res.status(400).send('Invalid payment confirmation link.');
      return;
    }
    const payment = await getPaymentByConfirmToken(token);
    if (!payment) {
      res.status(404).send('Payment verification record not found.');
      return;
    }
    const baseUrl = getRequestBaseUrl(req);
    const invoiceUrl = `${baseUrl}/invoice/${payment.invoiceNumber}?t=${payment.receiptToken}`;
    const justUpdated =
      req.query.justConfirmed === '1'
        ? 'confirmed'
        : req.query.justDeclined === '1'
          ? 'declined'
          : '';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderWhatsappConfirmPage({ payment, invoiceUrl, justUpdated }));
  } catch {
    res.status(500).send('Unable to load payment verification page.');
  }
});

app.post('/api/payments/confirm-wa/:token', async (req, res) => {
  try {
    const token = typeof req.params.token === 'string' ? req.params.token.trim() : '';
    if (!/^[a-f0-9]{32,64}$/.test(token)) {
      res.status(400).send('Invalid payment confirmation link.');
      return;
    }
    const decision = req.body?.decision === 'decline' ? 'declined' : 'confirmed';
    const adminNote =
      typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 300) : '';

    const updated = await updatePaymentStatusByToken(token, decision, adminNote);
    if (!updated) {
      res.status(404).send('Payment record not found.');
      return;
    }

    const flag = decision === 'confirmed' ? 'justConfirmed=1' : 'justDeclined=1';
    res.redirect(303, `/api/payments/confirm-wa/${token}?${flag}`);
  } catch {
    res.status(500).send('Unable to confirm payment right now.');
  }
});

// Printable Official Invoice Page
app.get(['/invoice/:invoiceNumber', '/api/invoice/:invoiceNumber'], async (req, res) => {
  try {
    const invoiceNumber =
      typeof req.params.invoiceNumber === 'string' ? req.params.invoiceNumber.trim() : '';
    const receiptToken = typeof req.query.t === 'string' ? req.query.t.trim() : '';
    if (!/^INV-\d{4}-\d{4,8}$/.test(invoiceNumber) || !/^[a-f0-9]{16,64}$/.test(receiptToken)) {
      res.status(404).send('Invoice link is invalid or incomplete.');
      return;
    }
    const payment = await getPaymentByInvoiceAndToken(invoiceNumber, receiptToken);
    if (!payment) {
      res.status(404).send('Invoice not found.');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderOfficialInvoicePage(payment));
  } catch {
    res.status(500).send('Unable to render invoice.');
  }
});

// Direct Vector A4 PDF Invoice Download (works identically on phones, WhatsApp browser, and laptops)
app.get(['/invoice/:invoiceNumber/pdf', '/api/invoice/:invoiceNumber/pdf'], async (req, res) => {
  try {
    const invoiceNumber =
      typeof req.params.invoiceNumber === 'string' ? req.params.invoiceNumber.trim() : '';
    const receiptToken = typeof req.query.t === 'string' ? req.query.t.trim() : '';
    if (!/^INV-\d{4}-\d{4,8}$/.test(invoiceNumber) || !/^[a-f0-9]{16,64}$/.test(receiptToken)) {
      res.status(404).send('Invoice PDF link is invalid or incomplete.');
      return;
    }
    const payment = await getPaymentByInvoiceAndToken(invoiceNumber, receiptToken);
    if (!payment) {
      res.status(404).send('Invoice not found.');
      return;
    }
    if (payment.status !== 'confirmed') {
      res.status(403).send('This invoice PDF is locked until Meet confirms the payment.');
      return;
    }
    const pdfBytes = await generateOfficialInvoicePdf(payment);
    const disposition = req.query.view === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="Invoice-${payment.invoiceNumber}.pdf"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.send(Buffer.from(pdfBytes));
  } catch (error) {
    console.error('Invoice PDF generation error:', error);
    res.status(500).send('Unable to generate invoice PDF right now.');
  }
});

// =========================================================
// LIVE WEBSITE SECURITY & SEO AUDITOR (SSRF-HARDENED)
// =========================================================
function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^::ffff:/, '');
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80') || ip.startsWith('ff')) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let candidate = rawUrl.trim();
  if (!candidate) throw new Error('Please enter a public website URL.');
  if (/^(javascript|data|file|vbscript):/i.test(candidate)) {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate) && !/^https?:\/\//i.test(candidate)) {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  if (!/^https?:\/\//i.test(candidate)) candidate = `https://${candidate}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Please enter a valid website URL (e.g. https://example.com).');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Private or localhost addresses cannot be audited.');
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or reserved IP addresses cannot be audited.');
    }
    return parsed;
  }
  const records = await dns.lookup(host, { all: true });
  if (!records.length) {
    throw new Error('Domain could not be resolved.');
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Target domain resolves to a private network address.');
    }
  }
  return parsed;
}

function extractMetaMatch(html: string, regex: RegExp): string {
  const m = html.match(regex);
  return m && m[1] ? m[1].replace(/\s+/g, ' ').trim().slice(0, 180) : '';
}

app.post('/api/tools/site-audit', async (req, res) => {
  try {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim().slice(0, 280) : '';
    let currentUrl = await assertSafePublicUrl(rawUrl);

    const startedAt = Date.now();
    let finalResponse: Response | null = null;
    let redirects = 0;

    while (redirects <= 2) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const resp = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'MeetPatelSiteAuditor/1.0 (+https://vercel.app)',
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          },
        });
        if (resp.status >= 300 && resp.status < 400 && resp.headers.get('location')) {
          const loc = resp.headers.get('location')!;
          if (redirects >= 2) {
            finalResponse = resp;
            break;
          }
          const nextUrl = new URL(loc, currentUrl);
          currentUrl = await assertSafePublicUrl(nextUrl.toString());
          redirects++;
          continue;
        }
        finalResponse = resp;
        break;
      } finally {
        clearTimeout(timer);
      }
    }

    if (!finalResponse) {
      res.status(502).json({ error: 'Unable to reach that website right now.' });
      return;
    }

    const latencyMs = Date.now() - startedAt;
    const httpsEnabled = currentUrl.protocol === 'https:';
    const contentType = finalResponse.headers.get('content-type') || '';

    // Cap HTML body read to 128 KB
    let htmlSnippet = '';
    if (/text\/html|application\/xhtml/i.test(contentType) && finalResponse.body) {
      const reader = finalResponse.body.getReader();
      const decoder = new TextDecoder();
      let bytesRead = 0;
      while (bytesRead < 131072) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          bytesRead += value.byteLength;
          htmlSnippet += decoder.decode(value, { stream: true });
        }
      }
      reader.cancel().catch(() => {});
    }

    const headerChecks = [
      {
        name: 'Strict-Transport-Security (HSTS)',
        key: 'strict-transport-security',
        points: 18,
        tip: 'Add HSTS to enforce HTTPS-only connections in browsers.',
      },
      {
        name: 'Content-Security-Policy (CSP)',
        key: 'content-security-policy',
        points: 18,
        tip: 'Define a strict CSP header to mitigate XSS and script injection.',
      },
      {
        name: 'X-Content-Type-Options',
        key: 'x-content-type-options',
        points: 12,
        tip: 'Set X-Content-Type-Options: nosniff to prevent MIME sniffing.',
      },
      {
        name: 'X-Frame-Options',
        key: 'x-frame-options',
        points: 10,
        tip: 'Set DENY or SAMEORIGIN (or CSP frame-ancestors) against clickjacking.',
      },
      {
        name: 'Referrer-Policy',
        key: 'referrer-policy',
        points: 8,
        tip: 'Use strict-origin-when-cross-origin to reduce referrer leakage.',
      },
      {
        name: 'Permissions-Policy',
        key: 'permissions-policy',
        points: 6,
        tip: 'Restrict unused browser features like camera, mic, or geolocation.',
      },
    ];

    let score = httpsEnabled ? 18 : 0;
    const recommendations: string[] = [];
    if (!httpsEnabled) {
      recommendations.push('Enable HTTPS / SSL certificate and redirect HTTP traffic to HTTPS.');
    }

    const headers = headerChecks.map((hc) => {
      const value = (finalResponse!.headers.get(hc.key) || '').trim();
      const present = Boolean(value);
      if (present) {
        score += hc.points;
      } else {
        recommendations.push(hc.tip);
      }
      return {
        name: hc.name,
        present,
        value: value ? value.slice(0, 120) : '',
        recommendation: present ? 'Configured' : hc.tip,
      };
    });

    const title = extractMetaMatch(htmlSnippet, /<title[^>]*>([\s\S]*?)<\/title>/i);
    const description =
      extractMetaMatch(
        htmlSnippet,
        /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["'][^>]*>/i,
      ) ||
      extractMetaMatch(
        htmlSnippet,
        /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["'][^>]*>/i,
      );
    const ogTitle =
      extractMetaMatch(
        htmlSnippet,
        /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["'][^>]*>/i,
      ) ||
      extractMetaMatch(
        htmlSnippet,
        /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:title["'][^>]*>/i,
      );
    const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(htmlSnippet);
    const hasCanonical = /<link[^>]+rel=["']canonical["']/i.test(htmlSnippet);

    if (title) score += 3;
    else recommendations.push('Add a clear <title> tag for SEO and browser tabs.');
    if (description) score += 3;
    else recommendations.push('Add a <meta name="description"> tag for search snippets.');
    if (ogTitle) score += 2;
    else recommendations.push('Add OpenGraph (og:title) tags for rich WhatsApp/social previews.');
    if (hasViewport) score += 2;
    else recommendations.push('Add a responsive <meta name="viewport"> tag for mobile screens.');

    score = Math.min(100, Math.max(0, score));
    const grade =
      score >= 92 ? 'A+' : score >= 82 ? 'A' : score >= 68 ? 'B' : score >= 52 ? 'C' : score >= 36 ? 'D' : 'F';

    res.json({
      url: rawUrl,
      finalUrl: currentUrl.toString(),
      statusCode: finalResponse.status,
      latencyMs,
      httpsEnabled,
      redirects,
      serverHeader: (finalResponse.headers.get('server') || '').slice(0, 60),
      score,
      grade,
      headers,
      seo: {
        title,
        description,
        ogTitle,
        hasViewport,
        hasCanonical,
      },
      recommendations: recommendations.slice(0, 6),
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    const isAbort = error instanceof Error && error.name === 'AbortError';
    const msg = isAbort
      ? 'Website took too long to respond (timeout after 7s).'
      : error instanceof Error
        ? error.message
        : 'Unable to audit that website right now.';
    res.status(400).json({ error: msg });
  }
});

// =========================================================
// SERVER-SIDE GEMINI AI COPILOT (FAST STREAMING + LIVE DB CONTEXT)
// =========================================================
app.get('/api/ai/status', (_req, res) => {
  res.json({
    configured: Boolean(process.env.GEMINI_API_KEY),
    model: 'gemini-3.5-flash-lite',
  });
});

app.post('/api/ai/help', async (req, res) => {
  const { prompt, focus = 'general', history = [], deep = false } = req.body ?? {};
  const cleanPrompt = typeof prompt === 'string' ? prompt.trim().slice(0, 2000) : '';
  const cleanFocus = typeof focus === 'string' ? focus.trim().slice(0, 40) : 'general';
  const modelId = deep === true ? 'gemini-helium' : 'gemini-3.5-flash-lite';

  if (!cleanPrompt) {
    res.status(400).json({ error: 'Please enter a question or topic for the AI Help Desk.' });
    return;
  }

  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'Gemini API key is not configured in Settings > Secrets yet.',
    });
    return;
  }

  const focusContextMap: Record<string, string> = {
    general: 'General portfolio orientation, engineering background, and navigation help.',
    security: 'Deep-dive into Cybersecurity (OWASP VAPT, Red Teaming, SOC/SIEM, Linux Forensics, Cloud/IAM Hardening, OSINT).',
    projects: 'Technical architecture, deployment stacks, and features across KartX, Sonara AI, Nexus AI, Panchi Studio, and G&T Lab.',
    scoping: 'Helping a client scope deliverables, timeline, and select the right Booking Topic or Scope Estimator preset.',
    hiring: 'Recruiter & hiring brief summarizing education, technical stack, shipped projects, and cybersecurity strengths.',
    scheduling: 'Checking live PostgreSQL booking availability and helping pick an open IST date & slot.',
  };

  // Pre-fetch live PostgreSQL availability for today + next 4 days (plus any explicit YYYY-MM-DD in prompt)
  const targetDates: string[] = [];
  const baseNow = new Date();
  for (let offset = 0; offset < 5; offset++) {
    const d = new Date(baseNow.getTime() + offset * 86400000);
    targetDates.push(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d));
  }
  const mentionedDates = cleanPrompt.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? [];
  for (const md of mentionedDates.slice(0, 2)) {
    if (!targetDates.includes(md)) targetDates.push(md);
  }

  const scheduleSnapshot = await Promise.all(
    targetDates.map(async (d) => {
      const slots = await getBookedSlotsByDate(d).catch(() => []);
      const confirmed = slots.filter((s) => s.status === 'confirmed').map((s) => s.appointmentTime);
      const pending = slots.filter((s) => s.status === 'pending').map((s) => s.appointmentTime);
      const open = STANDARD_TIME_SLOTS.filter((t) => !confirmed.includes(t));
      return `${d}: Open=[${open.join(', ') || 'None'}]${pending.length ? ` Pending=[${pending.join(', ')}]` : ''}${confirmed.length ? ` Booked=[${confirmed.join(', ')}]` : ''}`;
    }),
  );

  const safeHistory = Array.isArray(history)
    ? history
        .slice(-6)
        .filter(
          (h): h is { role: string; text: string } =>
            Boolean(h) &&
            (h.role === 'user' || h.role === 'assistant') &&
            typeof h.text === 'string' &&
            h.text.trim().length > 0,
        )
        .map((h) => `${h.role === 'user' ? 'Visitor' : 'Copilot'}: ${h.text.trim().slice(0, 900)}`)
        .join('\n\n')
    : '';

  const assembledInput = [
    `Current Date (IST): ${targetDates[0]}`,
    `Live PostgreSQL Booking Availability (IST):\n${scheduleSnapshot.join('\n')}`,
    `Active Desk Focus: ${focusContextMap[cleanFocus] ?? focusContextMap.general}`,
    safeHistory ? `Recent Conversation:\n${safeHistory}` : '',
    `Visitor Question:\n${cleanPrompt}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const stream = await ai.interactions.create({
      model: modelId,
      input: assembledInput,
      system_instruction: PORTFOLIO_SYSTEM_INSTRUCTION,
      ...(modelId === 'gemini-helium' ? { generation_config: { thinking_level: 'low' as const } } : {}),
      stream: true,
      store: false,
    });

    // Stream text immediately while buffering only potential trailing [[ACTION:...]] lines
    let pending = '';
    const emitCleanChunk = (rawChunk: string, flushAll = false) => {
      pending += rawChunk;

      // Extract any complete [[ACTION:{...}]] tags cleanly
      const actionRegex = /\[\[ACTION:(\{[^\n\]]*\})\]\]/g;
      let match: RegExpExecArray | null;
      while ((match = actionRegex.exec(pending)) !== null) {
        try {
          const parsedAction = JSON.parse(match[1]);
          res.write(`data: ${JSON.stringify({ action: parsedAction })}\n\n`);
        } catch {
          // Ignore malformed action JSON
        }
      }
      pending = pending.replace(/\[\[ACTION:\{[^\n\]]*\}\]\]\n?/g, '');

      if (flushAll) {
        const cleanTail = pending.replace(/\[\[ACTION:[\s\S]*$/, '').trimEnd();
        if (cleanTail) res.write(`data: ${JSON.stringify({ text: cleanTail })}\n\n`);
        pending = '';
        return;
      }

      const tagStart = pending.indexOf('[[');
      if (tagStart === -1) {
        // Keep last 1 char in case '[' starts at boundary of next delta
        if (pending.length > 1) {
          const safe = pending.slice(0, -1);
          pending = pending.slice(-1);
          res.write(`data: ${JSON.stringify({ text: safe })}\n\n`);
        }
      } else if (tagStart > 0) {
        const safe = pending.slice(0, tagStart);
        pending = pending.slice(tagStart);
        res.write(`data: ${JSON.stringify({ text: safe })}\n\n`);
      }
    };

    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        emitCleanChunk(event.delta.text, false);
      }
    }
    emitCleanChunk('', true);

    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (error) {
    console.error('Gemini AI Help error:', error);
    const rawMsg = error instanceof Error ? error.message : 'Unable to process AI request.';
    let friendlyMsg = rawMsg;
    if (/PERMISSION_DENIED|API_KEY_INVALID|401|403/i.test(rawMsg)) {
      friendlyMsg = 'Please check the GEMINI_API_KEY in Settings > Secrets.';
    } else if (/RESOURCE_EXHAUSTED|429/i.test(rawMsg)) {
      friendlyMsg = 'AI rate limit reached. Please wait a moment and try again.';
    }

    if (!res.headersSent) {
      res.status(502).json({ error: friendlyMsg });
    } else {
      res.write(`data: ${JSON.stringify({ error: friendlyMsg })}\n\n`);
      res.end();
    }
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use(express.static(path.join(ROOT_DIR, 'public')));
app.use(express.static(ROOT_DIR));

app.use((_req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'index.html'));
});

app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled server error:', err);
  if (res.headersSent) return;
  const msg = err instanceof Error ? err.message : 'Unexpected server error.';
  if (req.path.startsWith('/api')) {
    res.status(500).json({ error: msg });
  } else {
    res.status(500).send(msg);
  }
});

if (!process.env.VERCEL) {
  app.listen(PORT, HOST, () => {
    console.log(`Server running at http://${HOST}:${PORT}`);
  });
}

export default app;
