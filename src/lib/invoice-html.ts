export interface PaymentInvoiceView {
  id: number;
  invoiceNumber: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  projectTitle: string;
  websiteUrl?: string;
  packageName: string;
  currency: string;
  amount: number;
  paymentMethod: string;
  transactionRef: string;
  notes: string;
  status: string;
  confirmToken: string;
  receiptToken: string;
  adminNote: string;
  confirmedAt: Date | string | null;
  createdAt: Date | string;
}

export function sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.href.slice(0, 300);
  } catch {
    return '';
  }
}

export function escHtml(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatCurrencyAmount(amount: number, currency: string): string {
  if (currency === 'USD') {
    return `$${Number(amount).toLocaleString('en-US')} USD`;
  }
  return `₹${Number(amount).toLocaleString('en-IN')}`;
}

export function sanitizeWhatsappDigits(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export function renderWhatsappConfirmPage(opts: {
  payment: PaymentInvoiceView;
  invoiceUrl: string;
  justUpdated?: 'confirmed' | 'declined' | '';
}): string {
  const { payment, invoiceUrl, justUpdated } = opts;
  const formattedAmt = formatCurrencyAmount(payment.amount, payment.currency);
  const createdStr = new Date(payment.createdAt).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  });
  const confirmedStr = payment.confirmedAt
    ? new Date(payment.confirmedAt).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      })
    : '';

  const clientDigits = sanitizeWhatsappDigits(payment.clientPhone);
  const clientWaMsg = [
    `Hi ${payment.clientName},`,
    `Your payment of ${formattedAmt} for "${payment.projectTitle}" is CONFIRMED.`,
    `Official Invoice (${payment.invoiceNumber}): ${invoiceUrl}`,
    `Thank you for working with Meet Patel!`,
  ].join('\n');
  const clientWaHref = clientDigits
    ? `https://wa.me/${clientDigits}?text=${encodeURIComponent(clientWaMsg)}`
    : '';

  const isConfirmed = payment.status === 'confirmed';
  const isDeclined = payment.status === 'declined';
  const statusColor = isConfirmed ? '#22c55e' : isDeclined ? '#ef4444' : '#f2b705';
  const statusLabel = isConfirmed
    ? 'CONFIRMED · INVOICE ISSUED'
    : isDeclined
      ? 'DECLINED / NOT VERIFIED'
      : 'PENDING YOUR CONFIRMATION';

const safeJson = (val: unknown): string =>
  JSON.stringify(val).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

  const autoEmailScript =
    justUpdated === 'confirmed'
      ? `
    <script src="https://cdn.jsdelivr.net/npm/@emailjs/browser@4/dist/email.min.js"></script>
    <script>
      (function() {
        try {
          if (!window.emailjs) return;
          emailjs.init({ publicKey: '1ECUaypsI2wAvyMhM' });
          emailjs.send('service_ylz12zv', 'template_9iv8vbe', {
            to_email: ${safeJson(payment.clientEmail)},
            email: ${safeJson(payment.clientEmail)},
            user_email: ${safeJson(payment.clientEmail)},
            reply_to: 'mitpatel24112007@gmail.com',
            name: ${safeJson(payment.clientName)},
            to_name: ${safeJson(payment.clientName)},
            from_name: 'Meet Patel',
            form_type: 'Website Payment Invoice Confirmed',
            meeting_type: ${safeJson(payment.packageName + ' — ' + payment.projectTitle)},
            appointment_date: ${safeJson(payment.invoiceNumber)},
            appointment_time: ${safeJson(formattedAmt + ' (' + payment.paymentMethod + ')')},
            status: 'Paid & Confirmed',
            admin_note: ${safeJson('UTR/Txn: ' + payment.transactionRef)},
            message: ${safeJson(
              `Hi ${payment.clientName},\n\nYour payment of ${formattedAmt} (${payment.paymentMethod} Ref: ${payment.transactionRef}) for "${payment.projectTitle}" is confirmed.\n\nDownload / View Official Invoice (${payment.invoiceNumber}):\n${invoiceUrl}\n\nRegards,\nMeet Patel`
            )}
          }).then(function() {
            var el = document.getElementById('mailNotice');
            if (el) el.textContent = 'Invoice confirmation email sent to ' + ${safeJson(payment.clientEmail)};
          }).catch(function() {});
        } catch (e) {}
      })();
    </script>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Confirm Payment · ${escHtml(payment.invoiceNumber)} | Meet Patel</title>
  <style>
    :root { --bg: #050507; --card: #0e0e12; --alt: #16161d; --text: #f4f4f5; --muted: #a1a1aa; --border: rgba(255,255,255,0.1); --accent: #f2b705; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
    .card { width: min(560px, 100%); background: var(--card); border: 1px solid var(--border); border-radius: 18px; padding: 28px 24px; box-shadow: 0 24px 60px rgba(0,0,0,0.55); }
    .kicker { font-family: ui-monospace, monospace; font-size: 12px; color: var(--accent); letter-spacing: 0.04em; }
    h1 { font-size: 24px; margin: 8px 0 6px; letter-spacing: -0.02em; }
    .status { display: inline-block; margin-top: 6px; font-family: ui-monospace, monospace; font-size: 12px; font-weight: 700; color: ${statusColor}; }
    .rows { margin: 20px 0; border-top: 1px solid var(--border); }
    .row { display: flex; justify-content: space-between; gap: 14px; padding: 12px 0; border-bottom: 1px solid var(--border); font-size: 14px; }
    .row span:first-child { color: var(--muted); }
    .row strong { text-align: right; word-break: break-word; }
    .amt { font-size: 22px; color: var(--accent); font-family: ui-monospace, monospace; }
    .actions { display: grid; gap: 10px; margin-top: 20px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; width: 100%; min-height: 48px; padding: 12px 18px; border-radius: 10px; border: none; font-size: 15px; font-weight: 700; cursor: pointer; text-decoration: none; }
    .btn-confirm { background: #22c55e; color: #04130a; }
    .btn-primary { background: var(--accent); color: #050507; }
    .btn-wa { background: #25D366; color: #04130a; }
    .btn-outline { background: var(--alt); color: var(--text); border: 1px solid var(--border); }
    .btn-danger { background: transparent; color: #ef4444; border: 1px solid rgba(239,68,68,0.4); }
    input[type="text"] { width: 100%; min-height: 44px; padding: 10px 14px; border-radius: 8px; border: 1px solid var(--border); background: var(--alt); color: var(--text); font-size: 15px; margin-bottom: 4px; }
    .notice { margin-top: 14px; font-size: 13px; color: var(--muted); line-height: 1.5; }
  </style>
</head>
<body>
  <main class="card">
    <div class="kicker">MEET PATEL · PAYMENT VERIFICATION</div>
    <h1>${escHtml(payment.invoiceNumber)}</h1>
    <div class="status">${statusLabel}</div>

    <div class="rows">
      <div class="row"><span>Amount Received</span><strong class="amt">${escHtml(formattedAmt)}</strong></div>
      <div class="row"><span>Payment Rail</span><strong>${escHtml(payment.paymentMethod)}</strong></div>
      <div class="row"><span>UTR / Txn Reference</span><strong style="font-family:ui-monospace,monospace;">${escHtml(payment.transactionRef)}</strong></div>
      <div class="row"><span>Client Name</span><strong>${escHtml(payment.clientName)}</strong></div>
      <div class="row"><span>Client Email</span><strong>${escHtml(payment.clientEmail)}</strong></div>
      ${payment.clientPhone ? `<div class="row"><span>Client WhatsApp</span><strong>${escHtml(payment.clientPhone)}</strong></div>` : ''}
      <div class="row"><span>Website / Project</span><strong>${escHtml(payment.projectTitle)}</strong></div>
      ${sanitizeHttpUrl(payment.websiteUrl) ? `<div class="row"><span>Website Link</span><strong><a href="${escHtml(sanitizeHttpUrl(payment.websiteUrl))}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);text-decoration:none;word-break:break-all;">${escHtml(sanitizeHttpUrl(payment.websiteUrl))} ↗</a></strong></div>` : ''}
      <div class="row"><span>Package</span><strong>${escHtml(payment.packageName)}</strong></div>
      <div class="row"><span>Submitted (IST)</span><strong>${escHtml(createdStr)}</strong></div>
      ${confirmedStr ? `<div class="row"><span>Confirmed At</span><strong>${escHtml(confirmedStr)}</strong></div>` : ''}
    </div>

    ${
      !isConfirmed
        ? `
      <form method="POST" action="/api/payments/confirm-wa/${escHtml(payment.confirmToken)}" class="actions">
        <input type="text" name="adminNote" placeholder="Optional note for invoice (e.g., Phase 1 advance cleared)" maxlength="300" />
        <button type="submit" name="decision" value="confirm" class="btn btn-confirm">Confirm Payment &amp; Issue Instant Invoice</button>
        ${!isDeclined ? `<button type="submit" name="decision" value="decline" class="btn btn-danger">Decline / Reference Not Found</button>` : ''}
      </form>
      <p class="notice">Check your bank/UPI or PayPal credit matching <strong>${escHtml(payment.transactionRef)}</strong> before tapping Confirm. Once confirmed, the client's invoice updates immediately.</p>
    `
        : `
      <div class="actions">
        <a href="${escHtml(invoiceUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">View Official Client Invoice ↗</a>
        ${clientWaHref ? `<a href="${escHtml(clientWaHref)}" target="_blank" rel="noopener noreferrer" class="btn btn-wa">Send Invoice Link to Client on WhatsApp ↗</a>` : ''}
        <a href="/" class="btn btn-outline">Back to Portfolio</a>
      </div>
      <p class="notice" id="mailNotice">${justUpdated === 'confirmed' ? 'Dispatching invoice confirmation email to client...' : 'Invoice is live and ready for client download/print.'}</p>
    `
    }
  </main>
  ${autoEmailScript}
</body>
</html>`;
}

export function renderOfficialInvoicePage(payment: PaymentInvoiceView): string {
  const formattedAmt = formatCurrencyAmount(payment.amount, payment.currency);
  const safeSiteUrl = sanitizeHttpUrl(payment.websiteUrl);
  const issueDate = new Date(payment.confirmedAt || payment.createdAt).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
  const createdTime = new Date(payment.createdAt).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
  const isConfirmed = payment.status === 'confirmed';
  const isDeclined = payment.status === 'declined';

  if (!isConfirmed) {
    const gateColor = isDeclined ? '#b91c1c' : '#a16207';
    const gateBg = isDeclined ? '#fef2f2' : '#fefce8';
    const gateBorder = isDeclined ? '#fecaca' : '#fde047';
    const gateBadge = isDeclined ? 'PAYMENT DECLINED' : 'PENDING CONFIRMATION';
    const gateTitle = isDeclined
      ? 'Payment Could Not Be Verified'
      : 'Invoice Locked · Awaiting Confirmation';
    const gateText = isDeclined
      ? 'Meet could not match this payment reference. Please check your UTR / Transaction ID or contact Meet on WhatsApp for assistance.'
      : 'Your payment submission has been logged successfully. Your official printable invoice will unlock automatically the moment Meet confirms your payment.';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${isDeclined ? 'Payment Declined' : 'Pending Confirmation'} — ${escHtml(payment.invoiceNumber)} | Meet Patel Studio</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #efede8;
      color: #0f1115;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px 14px;
      -webkit-font-smoothing: antialiased;
    }
    .card {
      width: min(560px, 100%);
      background: #ffffff;
      border: 1px solid #e4e4e7;
      border-radius: 18px;
      overflow: hidden;
      box-shadow: 0 22px 54px rgba(15, 17, 21, 0.1);
    }
    .head {
      background: #0b0c10;
      color: #ffffff;
      padding: 26px 28px;
      border-bottom: 4px solid #f2b705;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .mono-mark {
      width: 42px;
      height: 42px;
      border-radius: 10px;
      background: linear-gradient(135deg, #f2b705, #d49700);
      color: #0b0c10;
      font-weight: 900;
      font-size: 16px;
      display: grid;
      place-items: center;
      flex-shrink: 0;
    }
    .brand-name { font-size: 17px; font-weight: 800; letter-spacing: -0.02em; }
    .brand-sub { font-size: 11.5px; color: #a1a1aa; margin-top: 2px; }
    .inv-id { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 13px; color: #f2b705; font-weight: 700; }
    .body { padding: 28px; }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 7px 13px;
      border-radius: 999px;
      background: ${gateBg};
      border: 1px solid ${gateBorder};
      color: ${gateColor};
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-size: 11.5px;
      font-weight: 800;
      letter-spacing: 0.06em;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: ${gateColor};
    }
    h1 { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; margin-top: 16px; color: #0f1115; }
    .desc { font-size: 14px; color: #52525b; line-height: 1.6; margin-top: 10px; }
    .summary {
      margin-top: 20px;
      border: 1px solid #e4e4e7;
      border-radius: 12px;
      background: #fafafa;
      padding: 16px 18px;
      display: grid;
      gap: 10px;
    }
    .row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 12px;
      font-size: 13px;
    }
    .row span:first-child { color: #71717a; }
    .row strong { color: #0f1115; text-align: right; word-break: break-word; }
    .row a { color: #1d4ed8; text-decoration: none; font-weight: 600; word-break: break-all; }
    .note {
      margin-top: 16px;
      padding: 12px 14px;
      border-radius: 10px;
      background: ${gateBg};
      border: 1px solid ${gateBorder};
      color: ${gateColor};
      font-size: 12.5px;
      line-height: 1.5;
    }
    .actions {
      margin-top: 22px;
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 42px;
      padding: 9px 18px;
      border-radius: 9px;
      font-size: 13px;
      font-weight: 700;
      text-decoration: none;
      cursor: pointer;
      border: 1px solid transparent;
    }
    .btn-dark { background: #0b0c10; color: #f8fafc; }
    .btn-light { background: #ffffff; color: #0f1115; border-color: #d4d4d8; }
    .hint {
      margin-top: 16px;
      font-size: 12px;
      color: #71717a;
      line-height: 1.5;
    }
  </style>
</head>
<body>
  <main class="card">
    <header class="head">
      <div class="brand">
        <div class="mono-mark">MP</div>
        <div>
          <div class="brand-name">Meet Patel Studio</div>
          <div class="brand-sub">Payment Verification Status</div>
        </div>
      </div>
      <div class="inv-id">${escHtml(payment.invoiceNumber)}</div>
    </header>
    <div class="body">
      <div class="badge"><span class="dot"></span>${gateBadge}</div>
      <h1>${gateTitle}</h1>
      <p class="desc">${gateText}</p>

      <div class="summary">
        <div class="row"><span>Client</span><strong>${escHtml(payment.clientName)}</strong></div>
        <div class="row"><span>Project</span><strong>${escHtml(payment.projectTitle)}</strong></div>
        ${safeSiteUrl ? `<div class="row"><span>Website</span><a href="${escHtml(safeSiteUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(safeSiteUrl)} ↗</a></div>` : ''}
        <div class="row"><span>Amount</span><strong style="font-family:ui-monospace,monospace;">${escHtml(formattedAmt)}</strong></div>
        <div class="row"><span>Method / Ref</span><strong style="font-family:ui-monospace,monospace;">${escHtml(payment.paymentMethod)} · ${escHtml(payment.transactionRef)}</strong></div>
        <div class="row"><span>Logged At</span><strong>${escHtml(createdTime)} IST</strong></div>
        <div class="row"><span>Invoice Status</span><strong style="color:${gateColor};">${isDeclined ? 'Declined' : 'Pending'}</strong></div>
      </div>

      ${payment.adminNote ? `<div class="note"><strong>Note from Meet:</strong> ${escHtml(payment.adminNote)}</div>` : ''}

      <div class="actions">
        ${!isDeclined ? `<button type="button" class="btn btn-dark" onclick="location.reload()">Refresh Status</button>` : ''}
        <a href="/" class="btn btn-light">← Back to Portfolio</a>
      </div>

      ${!isDeclined ? `<p class="hint">This page checks automatically every few seconds. As soon as Meet confirms your payment, your full invoice will open right here.</p>` : ''}
    </div>
  </main>
  ${
    !isDeclined
      ? `<script>
        setInterval(function() {
          fetch('/api/payments/status/' + encodeURIComponent(${JSON.stringify(payment.invoiceNumber)}) + '?t=' + encodeURIComponent(${JSON.stringify(payment.receiptToken)}))
            .then(function(r) { return r.json(); })
            .then(function(d) {
              if (d && d.status && d.status !== 'pending') location.reload();
            }).catch(function() {});
        }, 4000);
      </script>`
      : ''
  }
</body>
</html>`;
  }

  const statusBadge = 'PAID & CONFIRMED';
  const statusColor = '#15803d';
  const statusBg = '#dcfce7';
  const statusBorder = '#86efac';
  const displayAmt = formattedAmt;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Invoice ${escHtml(payment.invoiceNumber)} | Meet Patel Studio</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #efede8;
      color: #0f1115;
      padding: 20px 12px 44px;
      -webkit-font-smoothing: antialiased;
    }
    .toolbar {
      width: min(840px, 100%);
      margin: 0 auto 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      min-height: 40px;
      padding: 8px 16px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      border: 1px solid transparent;
      cursor: pointer;
      text-decoration: none;
      transition: transform 140ms ease, background 140ms ease;
    }
    .btn:active { transform: translateY(1px); }
    .btn-dark { background: #0f1115; color: #f8fafc; }
    .btn-dark:hover { background: #232730; }
    .btn-gold { background: #f2b705; color: #0f1115; font-weight: 700; }
    .btn-light { background: #ffffff; color: #0f1115; border-color: #d4d4d8; }
    .sheet {
      width: min(840px, 100%);
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #e4e4e7;
      border-radius: 16px;
      overflow: hidden;
      box-shadow: 0 22px 54px rgba(15, 17, 21, 0.1);
    }
    .masthead {
      background: #0b0c10;
      color: #f4f4f5;
      padding: 30px 38px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      flex-wrap: wrap;
      gap: 20px;
      border-bottom: 4px solid #f2b705;
    }
    .brand-row { display: flex; align-items: center; gap: 14px; }
    .monogram {
      width: 48px;
      height: 48px;
      border-radius: 12px;
      background: linear-gradient(135deg, #f2b705, #d49700);
      color: #0b0c10;
      font-weight: 900;
      font-size: 19px;
      letter-spacing: -0.04em;
      display: grid;
      place-items: center;
      flex-shrink: 0;
    }
    .brand-name { font-size: 22px; font-weight: 800; letter-spacing: -0.03em; color: #ffffff; }
    .brand-sub { font-size: 12.5px; color: #a1a1aa; margin-top: 3px; line-height: 1.45; }
    .inv-head-right { text-align: right; }
    .inv-kicker { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: #f2b705; }
    .inv-num { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 22px; font-weight: 800; color: #ffffff; margin-top: 4px; }
    .inv-date { font-size: 12px; color: #a1a1aa; margin-top: 4px; }
    .body { padding: 32px 38px 36px; }
    .status-strip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      padding: 12px 16px;
      border-radius: 10px;
      background: ${statusBg};
      border: 1px solid ${statusBorder};
      margin-bottom: 26px;
    }
    .status-pill {
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-size: 12px;
      font-weight: 800;
      letter-spacing: 0.05em;
      color: ${statusColor};
    }
    .status-meta { font-size: 12.5px; color: #3f3f46; }
    .meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 18px;
      margin-bottom: 26px;
    }
    .meta-card {
      padding: 18px 20px;
      border-radius: 12px;
      background: #fafafa;
      border: 1px solid #e4e4e7;
    }
    .meta-label {
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #71717a;
      margin-bottom: 8px;
    }
    .meta-primary { font-size: 15px; font-weight: 700; color: #0f1115; margin-bottom: 4px; }
    .meta-line { font-size: 13px; color: #3f3f46; line-height: 1.55; word-break: break-word; }
    .site-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding: 13px 16px;
      border-radius: 10px;
      background: #f8fafc;
      border: 1px dashed #cbd5e1;
      margin-bottom: 22px;
      font-size: 13px;
    }
    .site-banner a {
      color: #1d4ed8;
      font-weight: 600;
      text-decoration: none;
      word-break: break-all;
    }
    .site-banner a:hover { text-decoration: underline; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; }
    thead th {
      text-align: left;
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.07em;
      color: #52525b;
      padding: 12px 14px;
      background: #f4f4f5;
      border-top: 1px solid #e4e4e7;
      border-bottom: 1px solid #d4d4d8;
    }
    tbody td {
      padding: 18px 14px;
      border-bottom: 1px solid #e4e4e7;
      font-size: 14px;
      vertical-align: top;
      color: #18181b;
    }
    .num {
      text-align: right;
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-variant-numeric: tabular-nums;
      font-weight: 700;
      white-space: nowrap;
    }
    .summary-row {
      display: grid;
      grid-template-columns: 1.2fr 1fr;
      gap: 20px;
      margin-top: 24px;
      align-items: start;
    }
    .terms-box {
      font-size: 12px;
      color: #52525b;
      line-height: 1.6;
      padding: 16px 18px;
      border-radius: 10px;
      background: #fafafa;
      border: 1px solid #e4e4e7;
    }
    .terms-box strong { color: #18181b; display: block; margin-bottom: 4px; font-size: 12px; }
    .totals-card {
      border: 1px solid #d4d4d8;
      border-radius: 12px;
      overflow: hidden;
      background: #ffffff;
    }
    .t-line {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 11px 16px;
      font-size: 13px;
      color: #52525b;
      border-bottom: 1px solid #f4f4f5;
    }
    .t-grand {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 15px 16px;
      background: #0b0c10;
      color: #ffffff;
      font-size: 15px;
      font-weight: 800;
    }
    .t-grand .amt {
      font-family: ui-monospace, SFMono-Regular, monospace;
      color: #f2b705;
      font-size: 19px;
    }
    .signature-foot {
      margin-top: 30px;
      padding-top: 20px;
      border-top: 1px solid #e4e4e7;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      flex-wrap: wrap;
      gap: 16px;
      font-size: 12px;
      color: #71717a;
    }
    .sig-block { text-align: right; }
    .sig-name {
      font-family: Georgia, serif;
      font-style: italic;
      font-size: 20px;
      color: #0f1115;
      margin-bottom: 2px;
    }
    .sig-title { font-size: 11px; color: #71717a; font-family: ui-monospace, SFMono-Regular, monospace; }
    @media (max-width: 680px) {
      .masthead, .body { padding: 22px 18px; }
      .inv-head-right, .sig-block { text-align: left; }
      .meta-grid, .summary-row { grid-template-columns: 1fr; }
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .toolbar { display: none; }
      .sheet { border: none; box-shadow: none; border-radius: 0; width: 100%; }
      .masthead { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .status-strip, thead th, .t-grand { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <a href="/" class="btn btn-light">← Back to Portfolio</a>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      ${!isConfirmed && !isDeclined ? `<button type="button" class="btn btn-light" onclick="location.reload()">Refresh Status</button>` : ''}
      <button type="button" class="btn btn-light" id="copyInvUrlBtn">Copy Link</button>
      <button type="button" class="btn btn-gold" onclick="window.print()">Download / Print PDF</button>
    </div>
  </div>

  <article class="sheet">
    <header class="masthead">
      <div class="brand-row">
        <div class="monogram">MP</div>
        <div>
          <div class="brand-name">Meet Patel Studio</div>
          <div class="brand-sub">Full-Stack Web Engineering · Applied AI · Cybersecurity</div>
          <div class="brand-sub">Ahmedabad, Gujarat, India · mitpatel24112007@gmail.com</div>
        </div>
      </div>
      <div class="inv-head-right">
        <div class="inv-kicker">${isConfirmed ? 'Official Tax / Service Receipt' : 'Proforma Payment Bill'}</div>
        <div class="inv-num">${escHtml(payment.invoiceNumber)}</div>
        <div class="inv-date">Issued: ${escHtml(issueDate)} (IST)</div>
      </div>
    </header>

    <div class="body">
      <div class="status-strip">
        <div class="status-pill" id="invStatusTag">● ${statusBadge}</div>
        <div class="status-meta">Logged: ${escHtml(createdTime)} IST · Ref: <strong>${escHtml(payment.transactionRef)}</strong></div>
      </div>

      <section class="meta-grid">
        <div class="meta-card">
          <div class="meta-label">Billed To</div>
          <div class="meta-primary">${escHtml(payment.clientName)}</div>
          <div class="meta-line">${escHtml(payment.clientEmail)}</div>
          ${payment.clientPhone ? `<div class="meta-line">WhatsApp: ${escHtml(payment.clientPhone)}</div>` : ''}
        </div>
        <div class="meta-card">
          <div class="meta-label">Payment Details</div>
          <div class="meta-primary">${escHtml(payment.paymentMethod)} (${escHtml(payment.currency)})</div>
          <div class="meta-line">UTR / Txn ID: <strong style="font-family:ui-monospace,monospace;">${escHtml(payment.transactionRef)}</strong></div>
          ${payment.adminNote ? `<div class="meta-line">Remark: ${escHtml(payment.adminNote)}</div>` : `<div class="meta-line">Payee: ${payment.paymentMethod === 'PayPal' ? 'MEETKUMAR PRAMODKUMAR PATEL' : 'Patel Meet (mitpatel24112007@okhdfcbank)'}</div>`}
        </div>
      </section>

      ${
        safeSiteUrl
          ? `<div class="site-banner">
              <div><span style="color:#64748b;font-weight:600;margin-right:6px;">Billed Website / Domain:</span><a href="${escHtml(safeSiteUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(safeSiteUrl)} ↗</a></div>
              <span style="font-family:ui-monospace,monospace;font-size:11px;color:#475569;">LINKED TO INVOICE</span>
            </div>`
          : ''
      }

      <table>
        <thead>
          <tr>
            <th style="width:52%;">Project / Deliverable</th>
            <th style="width:26%;">Service Track</th>
            <th class="num" style="width:22%;">Amount</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <strong>${escHtml(payment.projectTitle)}</strong>
              ${safeSiteUrl ? `<div style="font-size:12px;color:#1d4ed8;margin-top:4px;">${escHtml(safeSiteUrl)}</div>` : ''}
              ${payment.notes ? `<div style="font-size:12.5px;color:#52525b;margin-top:6px;line-height:1.45;">${escHtml(payment.notes)}</div>` : ''}
            </td>
            <td>${escHtml(payment.packageName)}</td>
            <td class="num">${escHtml(displayAmt)}</td>
          </tr>
        </tbody>
      </table>

      <div class="summary-row">
        <div class="terms-box">
          <strong>Verification &amp; Terms</strong>
          This electronically issued invoice records the website development payment linked above. Once confirmed by Meet Patel, the status updates immediately to <em>PAID &amp; CONFIRMED</em> and stays accessible online at any time using your invoice number and email.
        </div>
        <div class="totals-card">
          <div class="t-line"><span>Subtotal</span><span class="num">${escHtml(displayAmt)}</span></div>
          <div class="t-line"><span>Additional Fees</span><span class="num">${payment.currency === 'USD' ? '$0' : '₹0'}</span></div>
          <div class="t-line"><span>Verification</span><span>${isConfirmed ? 'Verified' : isDeclined ? 'Declined' : 'Pending'}</span></div>
          <div class="t-grand">
            <span>Total ${isConfirmed ? 'Paid' : 'Amount'}</span>
            <span class="amt">${escHtml(displayAmt)}</span>
          </div>
        </div>
      </div>

      <footer class="signature-foot">
        <div>
          <div style="font-weight:600;color:#18181b;">Electronically Verified Receipt</div>
          <div style="margin-top:2px;">Invoice ID: ${escHtml(payment.invoiceNumber)} · Valid without physical signature</div>
        </div>
        <div class="sig-block">
          <div class="sig-name">Meet Patel</div>
          <div class="sig-title">FOUNDER · MEET PATEL STUDIO</div>
        </div>
      </footer>
    </div>
  </article>

  <script>
    (function() {
      var btn = document.getElementById('copyInvUrlBtn');
      if (btn) {
        btn.addEventListener('click', function() {
          var url = window.location.href;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(function() {
              btn.textContent = 'Link Copied!';
              setTimeout(function() { btn.textContent = 'Copy Link'; }, 1800);
            }).catch(function() {});
          }
        });
      }
    })();
  </script>
  ${
    !isConfirmed && !isDeclined
      ? `<script>
        setInterval(function() {
          fetch('/api/payments/status/' + encodeURIComponent(${JSON.stringify(payment.invoiceNumber)}) + '?t=' + encodeURIComponent(${JSON.stringify(payment.receiptToken)}))
            .then(function(r) { return r.json(); })
            .then(function(d) {
              if (d && d.status && d.status !== 'pending') location.reload();
            }).catch(function() {});
        }, 4500);
      </script>`
      : ''
  }
</body>
</html>`;
}
