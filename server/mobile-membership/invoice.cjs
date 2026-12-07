const fs = require('node:fs');
const path = require('node:path');
const { PDFDocument, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const fontBytes = fs.readFileSync(path.join(__dirname, 'fonts/NotoSansDevanagari-Regular.ttf'));
// Payment identifiers, totals and customer email are rendered without inventing
// GST registration, supplier address or taxation details absent from setup.
exports.createInvoicePdf = async (receipt, seller) => {
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fontBytes, { subset: true });
  const lines = [seller.name, seller.address || '', seller.email,
    seller.gstNumber ? `GSTIN: ${seller.gstNumber}` : '',
    'Payment Receipt', `Number: ${receipt.invoiceNumber}`,
    `Date: ${new Date(receipt.capturedAt).toISOString().slice(0, 10)}`,
    `Customer: ${receipt.customerName || ''}`, receipt.customerEmail || '', `Mobile: ${receipt.customerMobile || ''}`,
    `Plan: ${receipt.planName}`, `Payment: ${receipt._id}`, `${String(receipt.orderId).startsWith('sub_') ? 'Subscription' : 'Order'}: ${receipt.orderId}`,
    `Paid: ${receipt.currency} ${(receipt.amount / 100).toFixed(2)}`,
    `Membership valid until: ${new Date(receipt.expiresAt).toISOString().slice(0, 10)}`,
    'Payment confirmed by Razorpay. No additional payment is due.',
    'This payment receipt is not a GST tax invoice.'];
  let page, y = 0;
  for (const source of lines.filter(Boolean)) {
    const text = String(source).replace(/[\x00-\x1f]/g, ' ').slice(0, 600);
    let line = '';
    const draw = () => {
      if (y < 45) { page = pdf.addPage([595, 842]); y = 795; }
      page.drawText(line, { x: 42, y, size: 11, font, color: rgb(0.1, 0.1, 0.1) }); y -= 22; line = '';
    };
    for (const character of text) { if (font.widthOfTextAtSize(line + character, 11) > 510) draw(); line += character; }
    draw();
  }
  return Buffer.from(await pdf.save());
};
