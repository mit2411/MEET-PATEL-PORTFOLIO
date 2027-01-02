export interface PaymentInvoiceView {
  id: number;
  invoiceNumber: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  projectTitle: string;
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
  const issueDate = new Date(payment.confirmedAt || payment.createdAt).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
  const isConfirmed = payment.status === 'confirmed';
  const isDeclined = payment.status === 'declined';
  const statusBadge = isConfirmed ? 'PAID & CONFIRMED' : isDeclined ? 'DECLINED' : 'PENDING VERIFICATION';
  const statusColor = isConfirmed ? '#15803d' : isDeclined ? '#dc2626' : '#b45309';
  const statusBg = isConfirmed ? '#dcfce7' : isDeclined ? '#fee2e2' : '#fef3c7';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Invoice ${escHtml(payment.invoiceNumber)} | Meet Patel Studio</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f3f2ee; color: #111114; padding: 24px 14px 48px; }
    .toolbar { width: min(820px, 100%); margin: 0 auto 16px; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 42px; padding: 9px 18px; border-radius: 8px; font-size: 14px; font-weight: 600; border: none; cursor: pointer; text-decoration: none; }
    .btn-dark { background: #111114; color: #ffffff; }
    .btn-light { background: #ffffff; color: #111114; border: 1px solid #d4d4d8; }
    .sheet { width: min(820px, 100%); margin: 0 auto; background: #ffffff; border: 1px solid #e4e4e7; border-radius: 14px; padding: 40px; box-shadow: 0 18px 45px rgba(17,17,20,0.08); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 20px; padding-bottom: 24px; border-bottom: 2px solid #f2b705; }
    .brand { font-size: 24px; font-weight: 800; letter-spacing: -0.03em; }
    .brand-sub { font-size: 13px; color: #52525b; margin-top: 4px; }
    .inv-meta { text-align: right; }
    .inv-num { font-family: ui-monospace, monospace; font-size: 20px; font-weight: 700; }
    .status-tag { display: inline-block; margin-top: 8px; padding: 4px 10px; border-radius: 6px; font-family: ui-monospace, monospace; font-size: 12px; font-weight: 700; color: ${statusColor}; background: ${statusBg}; }
    .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin: 28px 0; }
    .label { font-family: ui-monospace, monospace; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #71717a; margin-bottom: 6px; }
    .val { font-size: 14px; line-height: 1.6; color: #27272a; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th { text-align: left; font-family: ui-monospace, monospace; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #71717a; padding: 12px; border-bottom: 1px solid #e4e4e7; background: #fafafa; }
    td { padding: 16px 12px; border-bottom: 1px solid #e4e4e7; font-size: 14px; vertical-align: top; }
    .num { text-align: right; font-family: ui-monospace, monospace; font-variant-numeric: tabular-nums; font-weight: 600; }
    .total-box { margin-top: 20px; display: flex; justify-content: flex-end; }
    .total-inner { width: min(320px, 100%); border: 1px solid #e4e4e7; border-radius: 10px; padding: 16px; background: #fafafa; }
    .total-row { display: flex; justify-content: space-between; font-size: 14px; margin-bottom: 8px; color: #52525b; }
    .total-row.grand { margin-top: 10px; padding-top: 10px; border-top: 1px solid #d4d4d8; font-size: 18px; font-weight: 800; color: #111114; margin-bottom: 0; }
    .foot { margin-top: 36px; padding-top: 20px; border-top: 1px solid #e4e4e7; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px; font-size: 12px; color: #71717a; }
    @media (max-width: 640px) {
      .sheet { padding: 22px 18px; }
      .cols { grid-template-columns: 1fr; gap: 16px; }
      .inv-meta { text-align: left; }
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .toolbar { display: none; }
      .sheet { border: none; box-shadow: none; padding: 12px; width: 100%; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <a href="/" class="btn btn-light">← Back to Portfolio</a>
    <div style="display:flex;gap:10px;flex-wrap:wrap;">
      ${!isConfirmed && !isDeclined ? `<button type="button" class="btn btn-light" onclick="location.reload()">Refresh Status</button>` : ''}
      <button type="button" class="btn btn-dark" onclick="window.print()">Download / Print PDF Invoice</button>
    </div>
  </div>

  <article class="sheet">
    <header class="head">
      <div>
        <div class="brand">Meet Patel</div>
        <div class="brand-sub">Full-Stack Web Development, AI &amp; Cybersecurity Studio</div>
        <div class="brand-sub">Ahmedabad, Gujarat, India · mitpatel24112007@gmail.com</div>
      </div>
      <div class="inv-meta">
        <div class="inv-num">${escHtml(payment.invoiceNumber)}</div>
        <div class="brand-sub">Date: ${escHtml(issueDate)} (IST)</div>
        <div class="status-tag" id="invStatusTag">${statusBadge}</div>
      </div>
    </header>

    <section class="cols">
      <div>
        <div class="label">Billed To</div>
        <div class="val">
          <strong>${escHtml(payment.clientName)}</strong><br />
          ${escHtml(payment.clientEmail)}<br />
          ${payment.clientPhone ? escHtml(payment.clientPhone) : ''}
        </div>
      </div>
      <div>
        <div class="label">Payment Verification</div>
        <div class="val">
          Method: <strong>${escHtml(payment.paymentMethod)}</strong><br />
          Ref / UTR ID: <strong style="font-family:ui-monospace,monospace;">${escHtml(payment.transactionRef)}</strong><br />
          ${payment.adminNote ? `Note: ${escHtml(payment.adminNote)}` : ''}
        </div>
      </div>
    </section>

    <table>
      <thead>
        <tr>
          <th>Description</th>
          <th>Package Track</th>
          <th class="num">Amount</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <strong>${escHtml(payment.projectTitle)}</strong>
            ${payment.notes ? `<div style="font-size:12px;color:#52525b;margin-top:4px;">${escHtml(payment.notes)}</div>` : ''}
          </td>
          <td>${escHtml(payment.packageName)}</td>
          <td class="num">${escHtml(formatCurrencyAmount(payment.amount, payment.currency))}</td>
        </tr>
      </tbody>
    </table>

    <div class="total-box">
      <div class="total-inner">
        <div class="total-row"><span>Subtotal</span><span class="num">${escHtml(formatCurrencyAmount(payment.amount, payment.currency))}</span></div>
        <div class="total-row"><span>Payment Status</span><span>${isConfirmed ? 'Cleared' : isDeclined ? 'Declined' : 'Awaiting Confirmation'}</span></div>
        <div class="total-row grand"><span>Total ${isConfirmed ? 'Paid' : 'Due'}</span><span class="num">${escHtml(formatCurrencyAmount(payment.amount, payment.currency))}</span></div>
      </div>
    </div>

    <footer class="foot">
      <div>Issued electronically by Meet Patel · No physical signature required.</div>
      <div>Verification Code: ${escHtml(payment.invoiceNumber)}</div>
    </footer>
  </article>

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
