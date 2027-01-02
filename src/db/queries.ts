import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from './index.ts';
import { bookings, messages, payments, portalAccess, siteSettings, users } from './schema.ts';
import { isAdminEmail } from '../middleware/auth.ts';

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName = '',
  photoUrl = '',
) {
  try {
    const role = isAdminEmail(email) ? 'admin' : 'user';
    const result = await db
      .insert(users)
      .values({ uid, email, displayName, photoUrl, role })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, displayName, photoUrl, role },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Unable to sync user profile. Please try again.', { cause: error });
  }
}

export async function getBookedSlotsByDate(appointmentDate: string) {
  try {
    const rows = await db
      .select({
        appointmentTime: bookings.appointmentTime,
        status: bookings.status,
      })
      .from(bookings)
      .where(
        and(
          eq(bookings.appointmentDate, appointmentDate),
          inArray(bookings.status, ['confirmed', 'pending']),
        ),
      );
    return rows;
  } catch (error) {
    console.error('Availability lookup failed:', error);
    throw new Error('Unable to check slot availability.', { cause: error });
  }
}

export async function getUserBookings(userId: number, email: string) {
  try {
    const condition = email
      ? or(eq(bookings.userId, userId), eq(bookings.clientEmail, email.toLowerCase()))
      : eq(bookings.userId, userId);

    return await db
      .select()
      .from(bookings)
      .where(condition)
      .orderBy(desc(bookings.createdAt))
      .limit(50);
  } catch (error) {
    console.error('Fetch user bookings failed:', error);
    throw new Error('Unable to load your bookings.', { cause: error });
  }
}

export async function getAllBookings() {
  try {
    return await db
      .select()
      .from(bookings)
      .orderBy(desc(bookings.createdAt))
      .limit(100);
  } catch (error) {
    console.error('Fetch all bookings failed:', error);
    throw new Error('Unable to load bookings.', { cause: error });
  }
}

export interface CreateBookingInput {
  userId: number | null;
  clientName: string;
  clientEmail: string;
  phone: string;
  meetingType: string;
  appointmentDate: string;
  appointmentTime: string;
  agenda: string;
}

export async function createBooking(input: CreateBookingInput) {
  try {
    const existingConfirmed = await db
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          eq(bookings.appointmentDate, input.appointmentDate),
          eq(bookings.appointmentTime, input.appointmentTime),
          eq(bookings.status, 'confirmed'),
        ),
      )
      .limit(1);

    if (existingConfirmed.length > 0) {
      return { conflict: true as const, booking: null };
    }

    const result = await db
      .insert(bookings)
      .values({
        userId: input.userId,
        clientName: input.clientName,
        clientEmail: input.clientEmail.toLowerCase(),
        phone: input.phone,
        meetingType: input.meetingType,
        appointmentDate: input.appointmentDate,
        appointmentTime: input.appointmentTime,
        agenda: input.agenda,
        status: 'pending',
        confirmationEmailSent: false,
      })
      .returning();

    return { conflict: false as const, booking: result[0] };
  } catch (error) {
    console.error('Create booking failed:', error);
    throw new Error('Unable to save booking request.', { cause: error });
  }
}

export async function confirmBooking(id: number, adminNote = '') {
  try {
    const result = await db
      .update(bookings)
      .set({
        status: 'confirmed',
        adminNote,
        confirmedAt: new Date(),
      })
      .where(eq(bookings.id, id))
      .returning();
    return result[0] ?? null;
  } catch (error) {
    console.error('Confirm booking failed:', error);
    throw new Error('Unable to confirm booking.', { cause: error });
  }
}

export async function markConfirmationEmailSent(id: number) {
  try {
    const result = await db
      .update(bookings)
      .set({ confirmationEmailSent: true })
      .where(eq(bookings.id, id))
      .returning();
    return result[0] ?? null;
  } catch (error) {
    console.error('Update email status failed:', error);
    throw new Error('Unable to update email delivery status.', { cause: error });
  }
}

export async function declineBooking(id: number, adminNote = '') {
  try {
    const result = await db
      .update(bookings)
      .set({
        status: 'declined',
        adminNote,
      })
      .where(eq(bookings.id, id))
      .returning();
    return result[0] ?? null;
  } catch (error) {
    console.error('Decline booking failed:', error);
    throw new Error('Unable to update booking status.', { cause: error });
  }
}

export async function cancelOwnBooking(id: number, userId: number, email: string) {
  try {
    const ownerCond = email
      ? or(eq(bookings.userId, userId), eq(bookings.clientEmail, email.toLowerCase()))
      : eq(bookings.userId, userId);

    const result = await db
      .update(bookings)
      .set({ status: 'cancelled' })
      .where(and(eq(bookings.id, id), ownerCond))
      .returning();
    return result[0] ?? null;
  } catch (error) {
    console.error('Cancel booking failed:', error);
    throw new Error('Unable to cancel booking.', { cause: error });
  }
}

export async function createContactMessage(input: {
  userId: number | null;
  senderName: string;
  senderEmail: string;
  subject: string;
  body: string;
}) {
  try {
    const result = await db
      .insert(messages)
      .values({
        userId: input.userId,
        senderName: input.senderName,
        senderEmail: input.senderEmail.toLowerCase(),
        subject: input.subject,
        body: input.body,
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Create message failed:', error);
    throw new Error('Unable to store message.', { cause: error });
  }
}

export async function getAllMessages() {
  try {
    return await db
      .select()
      .from(messages)
      .orderBy(desc(messages.createdAt))
      .limit(100);
  } catch (error) {
    console.error('Fetch messages failed:', error);
    throw new Error('Unable to load inbox messages.', { cause: error });
  }
}

export async function getAllUsers() {
  try {
    return await db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        displayName: users.displayName,
        photoUrl: users.photoUrl,
        role: users.role,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt))
      .limit(200);
  } catch (error) {
    console.error('Fetch users failed:', error);
    throw new Error('Unable to load registered users.', { cause: error });
  }
}

export async function markMessageStatus(id: number, status: 'read' | 'unread') {
  try {
    const result = await db
      .update(messages)
      .set({ status })
      .where(eq(messages.id, id))
      .returning();
    return result[0] ?? null;
  } catch (error) {
    console.error('Update message status failed:', error);
    throw new Error('Unable to update message status.', { cause: error });
  }
}

export async function getPortalAccessRecord() {
  try {
    const rows = await db
      .select()
      .from(portalAccess)
      .where(eq(portalAccess.portalKey, 'db_portal'))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Fetch portal access failed:', error);
    throw new Error('Unable to read portal credentials.', { cause: error });
  }
}

export async function createInitialPortalPassword(passwordHash: string) {
  try {
    const inserted = await db
      .insert(portalAccess)
      .values({ portalKey: 'db_portal', passwordHash })
      .onConflictDoNothing({ target: portalAccess.portalKey })
      .returning();
    return inserted.length > 0;
  } catch (error) {
    console.error('Initialize portal password failed:', error);
    throw new Error('Unable to initialize portal password.', { cause: error });
  }
}

export async function upsertPortalPassword(passwordHash: string) {
  try {
    const result = await db
      .insert(portalAccess)
      .values({ portalKey: 'db_portal', passwordHash, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: portalAccess.portalKey,
        set: { passwordHash, updatedAt: new Date() },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Update portal password failed:', error);
    throw new Error('Unable to save portal password.', { cause: error });
  }
}

export async function getSiteSetting(key: string): Promise<string> {
  try {
    const rows = await db
      .select({ value: siteSettings.settingValue })
      .from(siteSettings)
      .where(eq(siteSettings.settingKey, key))
      .limit(1);
    return rows[0]?.value ?? '';
  } catch (error) {
    console.error('Fetch site setting failed:', error);
    return '';
  }
}

export async function upsertSiteSetting(key: string, value: string) {
  try {
    const result = await db
      .insert(siteSettings)
      .values({ settingKey: key, settingValue: value, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: siteSettings.settingKey,
        set: { settingValue: value, updatedAt: new Date() },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Update site setting failed:', error);
    throw new Error('Unable to save setting.', { cause: error });
  }
}

export interface CreatePaymentInput {
  userId: number | null;
  invoiceNumber: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  projectTitle: string;
  websiteUrl: string;
  packageName: string;
  currency: 'INR' | 'USD';
  amount: number;
  paymentMethod: 'UPI' | 'PayPal';
  transactionRef: string;
  notes: string;
  confirmToken: string;
  receiptToken: string;
}

export async function createPaymentRecord(input: CreatePaymentInput) {
  try {
    const existing = await db
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.transactionRef, input.transactionRef),
          inArray(payments.status, ['pending', 'confirmed']),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      return { duplicate: true as const, payment: null };
    }

    const result = await db
      .insert(payments)
      .values({
        userId: input.userId,
        invoiceNumber: input.invoiceNumber,
        clientName: input.clientName,
        clientEmail: input.clientEmail.toLowerCase(),
        clientPhone: input.clientPhone,
        projectTitle: input.projectTitle,
        websiteUrl: input.websiteUrl,
        packageName: input.packageName,
        currency: input.currency,
        amount: input.amount,
        paymentMethod: input.paymentMethod,
        transactionRef: input.transactionRef,
        notes: input.notes,
        status: 'pending',
        confirmToken: input.confirmToken,
        receiptToken: input.receiptToken,
      })
      .returning();

    return { duplicate: false as const, payment: result[0] };
  } catch (error) {
    console.error('Create payment failed:', error);
    throw new Error('Unable to record payment.', { cause: error });
  }
}

export async function getPaymentByConfirmToken(confirmToken: string) {
  try {
    const rows = await db
      .select()
      .from(payments)
      .where(eq(payments.confirmToken, confirmToken))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Fetch payment by token failed:', error);
    throw new Error('Unable to locate payment verification record.', { cause: error });
  }
}

export async function getPaymentByInvoiceAndToken(invoiceNumber: string, receiptToken: string) {
  try {
    const rows = await db
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.invoiceNumber, invoiceNumber),
          eq(payments.receiptToken, receiptToken),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Fetch invoice failed:', error);
    throw new Error('Unable to load invoice.', { cause: error });
  }
}

export async function getPaymentByInvoiceAndEmail(invoiceNumber: string, clientEmail: string) {
  try {
    const rows = await db
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.invoiceNumber, invoiceNumber.toUpperCase()),
          eq(payments.clientEmail, clientEmail.trim().toLowerCase()),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Lookup invoice failed:', error);
    throw new Error('Unable to look up invoice.', { cause: error });
  }
}

export async function getUserPayments(userId: number, email: string) {
  try {
    const condition = email
      ? or(eq(payments.userId, userId), eq(payments.clientEmail, email.toLowerCase()))
      : eq(payments.userId, userId);

    return await db
      .select({
        id: payments.id,
        invoiceNumber: payments.invoiceNumber,
        clientName: payments.clientName,
        clientEmail: payments.clientEmail,
        projectTitle: payments.projectTitle,
        websiteUrl: payments.websiteUrl,
        packageName: payments.packageName,
        currency: payments.currency,
        amount: payments.amount,
        paymentMethod: payments.paymentMethod,
        transactionRef: payments.transactionRef,
        status: payments.status,
        receiptToken: payments.receiptToken,
        confirmedAt: payments.confirmedAt,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .where(condition)
      .orderBy(desc(payments.createdAt))
      .limit(50);
  } catch (error) {
    console.error('Fetch user payments failed:', error);
    throw new Error('Unable to load your payments.', { cause: error });
  }
}

export async function getAllPayments() {
  try {
    return await db
      .select({
        id: payments.id,
        userId: payments.userId,
        invoiceNumber: payments.invoiceNumber,
        clientName: payments.clientName,
        clientEmail: payments.clientEmail,
        clientPhone: payments.clientPhone,
        projectTitle: payments.projectTitle,
        websiteUrl: payments.websiteUrl,
        packageName: payments.packageName,
        currency: payments.currency,
        amount: payments.amount,
        paymentMethod: payments.paymentMethod,
        transactionRef: payments.transactionRef,
        notes: payments.notes,
        status: payments.status,
        receiptToken: payments.receiptToken,
        adminNote: payments.adminNote,
        confirmedAt: payments.confirmedAt,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .orderBy(desc(payments.createdAt))
      .limit(100);
  } catch (error) {
    console.error('Fetch all payments failed:', error);
    throw new Error('Unable to load payments.', { cause: error });
  }
}

export async function updatePaymentStatusById(
  id: number,
  status: 'confirmed' | 'declined',
  adminNote = '',
) {
  try {
    const result = await db
      .update(payments)
      .set({
        status,
        adminNote,
        ...(status === 'confirmed' ? { confirmedAt: new Date() } : {}),
      })
      .where(eq(payments.id, id))
      .returning();
    return result[0] ?? null;
  } catch (error) {
    console.error('Update payment status failed:', error);
    throw new Error('Unable to update payment status.', { cause: error });
  }
}

export async function updatePaymentStatusByToken(
  confirmToken: string,
  status: 'confirmed' | 'declined',
  adminNote = '',
) {
  try {
    const result = await db
      .update(payments)
      .set({
        status,
        adminNote,
        ...(status === 'confirmed' ? { confirmedAt: new Date() } : {}),
      })
      .where(eq(payments.confirmToken, confirmToken))
      .returning();
    return result[0] ?? null;
  } catch (error) {
    console.error('Token payment update failed:', error);
    throw new Error('Unable to update payment status.', { cause: error });
  }
}
