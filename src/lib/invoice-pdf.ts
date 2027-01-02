import { PDFDocument, PDFName, PDFString, StandardFonts, degrees, rgb } from 'pdf-lib';
import type { PDFFont, PDFPage, RGB } from 'pdf-lib';
import { sanitizeHttpUrl, type PaymentInvoiceView } from './invoice-html.ts';
import { MEET_SIGNATURE_PNG_BASE64 } from './signature-data.ts';

function safePdfText(input: unknown): string {
  return String(input ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[•·]/g, '|')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    // Replace any remaining non-WinAnsi characters safely so pdf-lib never throws
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
}

function formatPdfAmount(amount: number, currency: string): string {
  const num = Number(amount);
  const formatted = Number.isFinite(num)
    ? num.toLocaleString('en-IN', {
        minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
        maximumFractionDigits: 2,
      })
    : '0';
  return currency === 'USD' ? `$${formatted}` : `Rs. ${formatted}`;
}

function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const cleaned = safePdfText(text);
  if (!cleaned) return [];
  const paragraphs = cleaned.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        // Break overly long single token (e.g., long URL or UTR) safely
        if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
          let chunk = '';
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, fontSize) <= maxWidth) {
              chunk += ch;
            } else {
              if (chunk) lines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function addLinkAnnotation(
  pdfDoc: PDFDocument,
  page: PDFPage,
  x: number,
  y: number,
  width: number,
  height: number,
  url: string,
): void {
  const linkAnnot = pdfDoc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [x, y, x + width, y + height],
    Border: [0, 0, 0],
    A: {
      Type: 'Action',
      S: 'URI',
      URI: PDFString.of(url),
    },
  });
  const ref = pdfDoc.context.register(linkAnnot);
  const existing = page.node.lookup(PDFName.of('Annots'));
  if (existing && 'push' in existing && typeof existing.push === 'function') {
    existing.push(ref);
  } else {
    page.node.set(PDFName.of('Annots'), pdfDoc.context.obj([ref]));
  }
}

function drawCheckmark(page: PDFPage, cx: number, cy: number, size: number, color: RGB, thickness: number): void {
  page.drawLine({
    start: { x: cx - size * 0.45, y: cy - size * 0.05 },
    end: { x: cx - size * 0.1, y: cy - size * 0.38 },
    thickness,
    color,
  });
  page.drawLine({
    start: { x: cx - size * 0.1, y: cy - size * 0.38 },
    end: { x: cx + size * 0.5, y: cy + size * 0.36 },
    thickness,
    color,
  });
}

export async function generateOfficialInvoicePdf(payment: PaymentInvoiceView): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Invoice ${payment.invoiceNumber} | Meet Patel`);
  pdfDoc.setAuthor('Meet Patel');
  pdfDoc.setSubject(`Official Payment Receipt ${payment.invoiceNumber}`);
  pdfDoc.setCreator('Meet Patel');

  // Exact A4 size in PDF points
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN = 36;
  const CONTENT_W = PAGE_W - MARGIN * 2;
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);
  const fontMonoBold = await pdfDoc.embedFont(StandardFonts.CourierBold);

  // Palette
  const obsidian = rgb(0.035, 0.043, 0.063);
  const gold = rgb(0.949, 0.718, 0.02);
  const goldDark = rgb(0.831, 0.592, 0.0);
  const white = rgb(1, 1, 1);
  const zinc900 = rgb(0.094, 0.094, 0.106);
  const zinc700 = rgb(0.247, 0.247, 0.275);
  const zinc600 = rgb(0.322, 0.322, 0.357);
  const zinc500 = rgb(0.443, 0.443, 0.478);
  const zinc400 = rgb(0.631, 0.631, 0.667);
  const zinc300 = rgb(0.831, 0.831, 0.847);
  const zinc200 = rgb(0.894, 0.894, 0.906);
  const zinc100 = rgb(0.957, 0.957, 0.961);
  const zinc50 = rgb(0.98, 0.98, 0.98);
  const green700 = rgb(0.082, 0.502, 0.239);
  const green600 = rgb(0.086, 0.639, 0.29);
  const green100 = rgb(0.863, 0.988, 0.906);
  const green50 = rgb(0.941, 0.992, 0.957);
  const green300 = rgb(0.525, 0.937, 0.675);
  const blue700 = rgb(0.114, 0.306, 0.847);
  const blue600 = rgb(0.145, 0.388, 0.922);
  const blue50 = rgb(0.973, 0.98, 0.988);
  const blue200 = rgb(0.859, 0.918, 0.996);

  const safeSiteUrl = sanitizeHttpUrl(payment.websiteUrl);
  const displayAmt = formatPdfAmount(payment.amount, payment.currency);
  const zeroFee = payment.currency === 'USD' ? '$0' : 'Rs. 0';

  const issueDate = safePdfText(
    new Date(payment.confirmedAt || payment.createdAt).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    }),
  );
  const loggedDate = safePdfText(
    new Date(payment.createdAt).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    }),
  );

  // Subtle diagonal PAID watermark across center of page
  page.drawText('PAID', {
    x: 150,
    y: 295,
    size: 112,
    font: fontBold,
    color: green600,
    opacity: 0.045,
    rotate: degrees(24),
  });

  // Top gold accent bar
  page.drawRectangle({
    x: 0,
    y: PAGE_H - 6,
    width: PAGE_W,
    height: 6,
    color: gold,
  });

  // Obsidian Masthead
  const headerH = 114;
  const headerY = PAGE_H - 6 - headerH;
  page.drawRectangle({
    x: 0,
    y: headerY,
    width: PAGE_W,
    height: headerH,
    color: obsidian,
  });

  // Gold hairline beneath header
  page.drawRectangle({
    x: 0,
    y: headerY - 2,
    width: PAGE_W,
    height: 2,
    color: goldDark,
  });

  // Monogram badge "MP"
  const monoX = MARGIN;
  const monoY = headerY + 34;
  const monoSize = 46;
  page.drawRectangle({
    x: monoX,
    y: monoY,
    width: monoSize,
    height: monoSize,
    color: gold,
  });
  const mpW = fontBold.widthOfTextAtSize('MP', 19);
  page.drawText('MP', {
    x: monoX + (monoSize - mpW) / 2,
    y: monoY + 16,
    size: 19,
    font: fontBold,
    color: obsidian,
  });

  // Brand name + contact info
  const brandTextX = monoX + monoSize + 15;
  page.drawText('Meet Patel', {
    x: brandTextX,
    y: headerY + 66,
    size: 23,
    font: fontBold,
    color: white,
  });
  page.drawText('Full-Stack Web Engineering  |  Applied AI  |  Cybersecurity', {
    x: brandTextX,
    y: headerY + 48,
    size: 9.2,
    font: fontRegular,
    color: zinc400,
  });
  page.drawText('Ahmedabad, Gujarat, India  |  mitpatel24112007@gmail.com', {
    x: brandTextX,
    y: headerY + 34,
    size: 9.2,
    font: fontRegular,
    color: zinc400,
  });

  // Right-aligned invoice metadata inside header
  const kicker = 'OFFICIAL SERVICE RECEIPT';
  const kickerW = fontMonoBold.widthOfTextAtSize(kicker, 8.2);
  page.drawText(kicker, {
    x: PAGE_W - MARGIN - kickerW,
    y: headerY + 74,
    size: 8.2,
    font: fontMonoBold,
    color: gold,
  });
  const invNumText = safePdfText(payment.invoiceNumber);
  const invNumW = fontMonoBold.widthOfTextAtSize(invNumText, 16.5);
  page.drawText(invNumText, {
    x: PAGE_W - MARGIN - invNumW,
    y: headerY + 51,
    size: 16.5,
    font: fontMonoBold,
    color: white,
  });
  const issuedLine = `Issued: ${issueDate} (IST)`;
  const issuedW = fontRegular.widthOfTextAtSize(issuedLine, 9);
  page.drawText(issuedLine, {
    x: PAGE_W - MARGIN - issuedW,
    y: headerY + 35,
    size: 9,
    font: fontRegular,
    color: zinc400,
  });

  let cursorY = headerY - 26;

  // Paid & Confirmed Status Strip
  const stripH = 34;
  page.drawRectangle({
    x: MARGIN,
    y: cursorY - stripH,
    width: CONTENT_W,
    height: stripH,
    color: green100,
    borderColor: green300,
    borderWidth: 1,
  });
  drawCheckmark(page, MARGIN + 18, cursorY - stripH / 2 + 1, 10, green700, 1.8);
  page.drawText('PAID & CONFIRMED', {
    x: MARGIN + 30,
    y: cursorY - 21,
    size: 9.5,
    font: fontMonoBold,
    color: green700,
  });
  const refStrip = safePdfText(`Verified & Logged: ${loggedDate} IST  |  Ref: ${payment.transactionRef}`);
  const refStripSize = refStrip.length > 58 ? 7.8 : 8.5;
  const refStripW = fontRegular.widthOfTextAtSize(refStrip, refStripSize);
  page.drawText(refStrip, {
    x: PAGE_W - MARGIN - 12 - refStripW,
    y: cursorY - 20.5,
    size: refStripSize,
    font: fontRegular,
    color: zinc700,
  });

  cursorY -= stripH + 20;

  // Two-column info cards: Billed To & Payment Details
  const gap = 14;
  const cardW = (CONTENT_W - gap) / 2;

  const clientNameLines = wrapText(payment.clientName, fontBold, 12, cardW - 28);
  const clientEmailLines = wrapText(payment.clientEmail, fontRegular, 9.5, cardW - 28);
  const clientPhoneLines = payment.clientPhone
    ? wrapText(`WhatsApp: ${payment.clientPhone}`, fontRegular, 9.2, cardW - 28)
    : [];

  const payeeRaw = payment.adminNote
    ? `Remark: ${payment.adminNote}`
    : payment.paymentMethod === 'PayPal'
      ? 'Payee: MEETKUMAR PRAMODKUMAR PATEL'
      : 'Payee: Patel Meet (mitpatel24112007@okhdfcbank)';
  const payTitle = safePdfText(`${payment.paymentMethod}  |  ${payment.currency}`);
  const payRefLines = wrapText(`UTR / Txn ID: ${payment.transactionRef}`, fontMonoBold, 8.8, cardW - 28);
  const payeeLines = wrapText(payeeRaw, fontRegular, 8.8, cardW - 28);

  const leftCardContentH = 28 + clientNameLines.length * 15 + clientEmailLines.length * 13 + clientPhoneLines.length * 13 + 12;
  const rightCardContentH = 28 + 15 + payRefLines.length * 13 + payeeLines.length * 12.5 + 12;
  const cardH = Math.max(92, leftCardContentH, rightCardContentH);

  // Left card: Billed To
  page.drawRectangle({
    x: MARGIN,
    y: cursorY - cardH,
    width: cardW,
    height: cardH,
    color: zinc50,
    borderColor: zinc200,
    borderWidth: 0.9,
  });
  page.drawRectangle({
    x: MARGIN,
    y: cursorY - 3,
    width: cardW,
    height: 3,
    color: zinc900,
  });
  page.drawText('BILLED TO', {
    x: MARGIN + 14,
    y: cursorY - 20,
    size: 7.8,
    font: fontMonoBold,
    color: zinc500,
  });
  let ly = cursorY - 37;
  for (const line of clientNameLines) {
    page.drawText(line, { x: MARGIN + 14, y: ly, size: 12, font: fontBold, color: obsidian });
    ly -= 15;
  }
  for (const line of clientEmailLines) {
    page.drawText(line, { x: MARGIN + 14, y: ly, size: 9.5, font: fontRegular, color: zinc700 });
    ly -= 13;
  }
  for (const line of clientPhoneLines) {
    page.drawText(line, { x: MARGIN + 14, y: ly, size: 9.2, font: fontRegular, color: zinc600 });
    ly -= 13;
  }

  // Right card: Payment Details
  const rightX = MARGIN + cardW + gap;
  page.drawRectangle({
    x: rightX,
    y: cursorY - cardH,
    width: cardW,
    height: cardH,
    color: zinc50,
    borderColor: zinc200,
    borderWidth: 0.9,
  });
  page.drawRectangle({
    x: rightX,
    y: cursorY - 3,
    width: cardW,
    height: 3,
    color: goldDark,
  });
  page.drawText('PAYMENT DETAILS', {
    x: rightX + 14,
    y: cursorY - 20,
    size: 7.8,
    font: fontMonoBold,
    color: zinc500,
  });
  let ry = cursorY - 37;
  page.drawText(payTitle, { x: rightX + 14, y: ry, size: 12, font: fontBold, color: obsidian });
  ry -= 15;
  for (const line of payRefLines) {
    page.drawText(line, { x: rightX + 14, y: ry, size: 8.8, font: fontMonoBold, color: zinc700 });
    ry -= 13;
  }
  for (const line of payeeLines) {
    page.drawText(line, { x: rightX + 14, y: ry, size: 8.8, font: fontRegular, color: zinc600 });
    ry -= 12.5;
  }

  cursorY -= cardH + 16;

  // Linked Website / Domain Banner (clickable hyperlink in PDF!)
  if (safeSiteUrl) {
    const labelPrefix = 'Website / Domain: ';
    const labelW = fontBold.widthOfTextAtSize(labelPrefix, 9.2);
    const maxSiteW = CONTENT_W - 118 - labelW;
    const urlLines = wrapText(safeSiteUrl, fontBold, 9.2, Math.max(160, maxSiteW));
    const bannerH = Math.max(34, 16 + urlLines.length * 12.5);

    page.drawRectangle({
      x: MARGIN,
      y: cursorY - bannerH,
      width: CONTENT_W,
      height: bannerH,
      color: blue50,
      borderColor: blue200,
      borderWidth: 0.9,
    });
    page.drawRectangle({
      x: MARGIN,
      y: cursorY - bannerH,
      width: 3.5,
      height: bannerH,
      color: blue600,
    });

    page.drawText(labelPrefix, {
      x: MARGIN + 14,
      y: cursorY - 20,
      size: 9.2,
      font: fontBold,
      color: zinc700,
    });
    let sy = cursorY - 20;
    for (const line of urlLines) {
      const lw = fontBold.widthOfTextAtSize(line, 9.2);
      page.drawText(line, {
        x: MARGIN + 14 + labelW,
        y: sy,
        size: 9.2,
        font: fontBold,
        color: blue700,
      });
      addLinkAnnotation(pdfDoc, page, MARGIN + 14 + labelW, sy - 2, lw, 12, safeSiteUrl);
      sy -= 12.5;
    }

    const vTag = 'VERIFIED LINK';
    const vTagW = fontMonoBold.widthOfTextAtSize(vTag, 7.6);
    page.drawText(vTag, {
      x: PAGE_W - MARGIN - 12 - vTagW,
      y: cursorY - 20,
      size: 7.6,
      font: fontMonoBold,
      color: blue700,
    });

    cursorY -= bannerH + 18;
  } else {
    cursorY -= 4;
  }

  // Line-Items Table
  const colIdxW = 36;
  const colAmtW = 104;
  const colTrackW = 136;
  const colDescW = CONTENT_W - colIdxW - colTrackW - colAmtW;

  const colIdxX = MARGIN;
  const colDescX = colIdxX + colIdxW;
  const colTrackX = colDescX + colDescW;
  const colAmtX = colTrackX + colTrackW;

  // Table header
  const thH = 29;
  page.drawRectangle({
    x: MARGIN,
    y: cursorY - thH,
    width: CONTENT_W,
    height: thH,
    color: zinc100,
    borderColor: zinc300,
    borderWidth: 0.9,
  });
  page.drawText('#', { x: colIdxX + 12, y: cursorY - 18, size: 7.8, font: fontMonoBold, color: zinc700 });
  page.drawText('PROJECT / DELIVERABLE', { x: colDescX + 8, y: cursorY - 18, size: 7.8, font: fontMonoBold, color: zinc700 });
  page.drawText('SERVICE TRACK', { x: colTrackX + 8, y: cursorY - 18, size: 7.8, font: fontMonoBold, color: zinc700 });
  const amtHeadW = fontMonoBold.widthOfTextAtSize('AMOUNT', 7.8);
  page.drawText('AMOUNT', { x: colAmtX + colAmtW - 12 - amtHeadW, y: cursorY - 18, size: 7.8, font: fontMonoBold, color: zinc700 });

  cursorY -= thH;

  // Row content height (dynamic wrapping so long notes never clip)
  const titleLines = wrapText(payment.projectTitle, fontBold, 11, colDescW - 16);
  const urlSubLines = safeSiteUrl ? wrapText(safeSiteUrl, fontRegular, 8.6, colDescW - 16) : [];
  const noteLines = payment.notes ? wrapText(payment.notes, fontRegular, 8.8, colDescW - 16) : [];
  const trackLines = wrapText(payment.packageName, fontRegular, 9.6, colTrackW - 16);

  const descH =
    titleLines.length * 14.5 +
    (urlSubLines.length ? 3 + urlSubLines.length * 11.5 : 0) +
    (noteLines.length ? 5 + noteLines.length * 12 : 0);
  const trackH = trackLines.length * 13;
  const rowH = Math.max(66, Math.max(descH, trackH) + 28);

  page.drawRectangle({
    x: MARGIN,
    y: cursorY - rowH,
    width: CONTENT_W,
    height: rowH,
    color: white,
    opacity: 0.9,
    borderColor: zinc200,
    borderWidth: 0.9,
  });

  // Row 01
  page.drawText('01', { x: colIdxX + 11, y: cursorY - 22, size: 9, font: fontMonoBold, color: zinc500 });

  let dy = cursorY - 22;
  for (const line of titleLines) {
    page.drawText(line, { x: colDescX + 8, y: dy, size: 11, font: fontBold, color: obsidian });
    dy -= 14.5;
  }
  if (urlSubLines.length) {
    dy -= 2;
    for (const line of urlSubLines) {
      page.drawText(line, { x: colDescX + 8, y: dy, size: 8.6, font: fontRegular, color: blue700 });
      dy -= 11.5;
    }
  }
  if (noteLines.length) {
    dy -= 4;
    for (const line of noteLines) {
      page.drawText(line, { x: colDescX + 8, y: dy, size: 8.8, font: fontRegular, color: zinc600 });
      dy -= 12;
    }
  }

  let ty = cursorY - 22;
  for (const line of trackLines) {
    page.drawText(line, { x: colTrackX + 8, y: ty, size: 9.6, font: fontRegular, color: zinc700 });
    ty -= 13;
  }

  const rowAmtW = fontMonoBold.widthOfTextAtSize(displayAmt, 11);
  page.drawText(displayAmt, {
    x: colAmtX + colAmtW - 12 - rowAmtW,
    y: cursorY - 22,
    size: 11,
    font: fontMonoBold,
    color: obsidian,
  });

  cursorY -= rowH + 22;

  // Summary Row: Terms box (left) + Totals card (right)
  const termsW = CONTENT_W * 0.52;
  const totalsGap = 16;
  const totalsW = CONTENT_W - termsW - totalsGap;
  const totalsX = MARGIN + termsW + totalsGap;

  const termsBody =
    'Thank you for your business. This official service receipt confirms full receipt of the payment referenced above for the listed web engineering project. Please retain this PDF or bookmark the online invoice link for your accounting records.';
  const termsLines = wrapText(termsBody, fontRegular, 8.7, termsW - 26);
  const termsH = Math.max(108, 30 + termsLines.length * 12.2 + 12);

  page.drawRectangle({
    x: MARGIN,
    y: cursorY - termsH,
    width: termsW,
    height: termsH,
    color: zinc50,
    borderColor: zinc200,
    borderWidth: 0.9,
  });
  page.drawText('ACKNOWLEDGEMENT & TERMS', {
    x: MARGIN + 13,
    y: cursorY - 20,
    size: 7.8,
    font: fontMonoBold,
    color: obsidian,
  });
  let termY = cursorY - 36;
  for (const line of termsLines) {
    page.drawText(line, { x: MARGIN + 13, y: termY, size: 8.7, font: fontRegular, color: zinc600 });
    termY -= 12.2;
  }

  // Totals Card
  const tLineH = 26;
  const tGrandH = 38;
  const totalsH = tLineH * 3 + tGrandH;
  page.drawRectangle({
    x: totalsX,
    y: cursorY - totalsH,
    width: totalsW,
    height: totalsH,
    color: white,
    borderColor: zinc300,
    borderWidth: 0.9,
  });

  const drawTotalRow = (idx: number, label: string, val: string, valColor: RGB, useMono: boolean) => {
    const rowTop = cursorY - idx * tLineH;
    page.drawText(label, { x: totalsX + 13, y: rowTop - 17, size: 9.2, font: fontRegular, color: zinc600 });
    const f = useMono ? fontMonoBold : fontBold;
    const vw = f.widthOfTextAtSize(val, 9.2);
    page.drawText(val, { x: totalsX + totalsW - 13 - vw, y: rowTop - 17, size: 9.2, font: f, color: valColor });
    page.drawLine({
      start: { x: totalsX, y: rowTop - tLineH },
      end: { x: totalsX + totalsW, y: rowTop - tLineH },
      thickness: 0.6,
      color: zinc100,
    });
  };
  drawTotalRow(0, 'Subtotal', displayAmt, zinc900, true);
  drawTotalRow(1, 'Taxes / Fees', zeroFee, zinc900, true);
  drawTotalRow(2, 'Status', 'Paid & Verified', green700, false);

  const grandTop = cursorY - tLineH * 3;
  page.drawRectangle({
    x: totalsX,
    y: grandTop - tGrandH,
    width: totalsW,
    height: tGrandH,
    color: obsidian,
  });
  page.drawText('TOTAL PAID', {
    x: totalsX + 13,
    y: grandTop - 23,
    size: 10,
    font: fontBold,
    color: white,
  });
  const grandSize = displayAmt.length > 13 ? 12 : 14.5;
  const grandW = fontMonoBold.widthOfTextAtSize(displayAmt, grandSize);
  page.drawText(displayAmt, {
    x: totalsX + totalsW - 13 - grandW,
    y: grandTop - 23.5,
    size: grandSize,
    font: fontMonoBold,
    color: gold,
  });

  // Footer: Verified Seal (left) + Authentic Handwritten Signature (right)
  const footerBaseY = Math.max(82, cursorY - Math.max(termsH, totalsH) - 122);
  page.drawLine({
    start: { x: MARGIN, y: footerBaseY + 96 },
    end: { x: PAGE_W - MARGIN, y: footerBaseY + 96 },
    thickness: 0.8,
    color: zinc200,
  });

  // Left: Verified double-ring seal
  const sealCx = MARGIN + 26;
  const sealCy = footerBaseY + 42;
  page.drawCircle({
    x: sealCx,
    y: sealCy,
    size: 24,
    color: green50,
    borderColor: green600,
    borderWidth: 1.8,
  });
  page.drawCircle({
    x: sealCx,
    y: sealCy,
    size: 19,
    borderColor: green300,
    borderWidth: 0.8,
  });
  drawCheckmark(page, sealCx, sealCy + 1, 14, green700, 2.2);

  page.drawText('Verified Official Receipt', {
    x: MARGIN + 60,
    y: footerBaseY + 51,
    size: 10.5,
    font: fontBold,
    color: obsidian,
  });
  page.drawText('Payment confirmed by Meet Patel', {
    x: MARGIN + 60,
    y: footerBaseY + 37,
    size: 8.8,
    font: fontRegular,
    color: zinc600,
  });
  page.drawText(`ID: ${safePdfText(payment.invoiceNumber)}`, {
    x: MARGIN + 60,
    y: footerBaseY + 24,
    size: 8,
    font: fontMono,
    color: zinc500,
  });

  // Right: Authentic handwritten M.P.Patel signature PNG
  const sigRuleW = 175;
  const sigRuleX = PAGE_W - MARGIN - sigRuleW;
  const sigRuleY = footerBaseY + 38;

  try {
    const sigBytes = Buffer.from(MEET_SIGNATURE_PNG_BASE64, 'base64');
    const sigImage = await pdfDoc.embedPng(sigBytes);
    const aspect = sigImage.width / sigImage.height;
    let drawH = 52;
    let drawW = drawH * aspect;
    if (drawW > 165) {
      drawW = 165;
      drawH = drawW / aspect;
    }
    page.drawImage(sigImage, {
      x: PAGE_W - MARGIN - drawW - 2,
      y: sigRuleY + 4,
      width: drawW,
      height: drawH,
    });
  } catch (err) {
    console.error('Failed to embed signature PNG into invoice PDF:', err);
  }

  page.drawLine({
    start: { x: sigRuleX, y: sigRuleY },
    end: { x: PAGE_W - MARGIN, y: sigRuleY },
    thickness: 1.2,
    color: zinc900,
  });
  const sigNameW = fontBold.widthOfTextAtSize('Meet Patel', 10.5);
  page.drawText('Meet Patel', {
    x: PAGE_W - MARGIN - sigNameW,
    y: sigRuleY - 14,
    size: 10.5,
    font: fontBold,
    color: obsidian,
  });
  const sigRole = 'AUTHORIZED SIGNATORY';
  const sigRoleW = fontMono.widthOfTextAtSize(sigRole, 7.6);
  page.drawText(sigRole, {
    x: PAGE_W - MARGIN - sigRoleW,
    y: sigRuleY - 25,
    size: 7.6,
    font: fontMono,
    color: zinc500,
  });

  // Bottom Document Footer Bar
  const docLineY = 44;
  page.drawLine({
    start: { x: MARGIN, y: docLineY + 14 },
    end: { x: PAGE_W - MARGIN, y: docLineY + 14 },
    thickness: 0.5,
    color: zinc200,
    dashArray: [3, 3],
  });
  page.drawText('MEET PATEL  |  AHMEDABAD, INDIA', {
    x: MARGIN,
    y: docLineY,
    size: 7.5,
    font: fontMono,
    color: zinc400,
  });
  const rightDoc = `ISSUED ${issueDate.toUpperCase()}  |  ${safePdfText(payment.invoiceNumber)}`;
  const rightDocW = fontMono.widthOfTextAtSize(rightDoc, 7.5);
  page.drawText(rightDoc, {
    x: PAGE_W - MARGIN - rightDocW,
    y: docLineY,
    size: 7.5,
    font: fontMono,
    color: zinc400,
  });

  return pdfDoc.save();
}
