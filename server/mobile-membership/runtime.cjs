const fs = require('node:fs');
const path = require('node:path');
let service, subscriptions;
exports.get = () => {
  if (service) return service;
  const root = path.resolve(__dirname, '..');
  // Models and transactions must use the API's existing Mongoose connection,
  // even when this nested package has its own peer dependencies installed.
  const backendRequire = require('node:module').createRequire(path.join(root, 'package.json'));
  const config = process.env.MOBILE_MEMBERSHIP_CONFIG ? JSON.parse(fs.readFileSync(process.env.MOBILE_MEMBERSHIP_CONFIG, 'utf8')) : {};
  const from = process.env.MEMBERSHIP_EMAIL_FROM || process.env.BREVO_FROM_EMAIL;
  const transport = process.env.BREVO_SMTP_USER && process.env.BREVO_SMTP_PASS && from ? require('nodemailer').createTransport({ host: process.env.BREVO_SMTP_HOST || 'smtp-relay.brevo.com', port: Number(process.env.BREVO_SMTP_PORT || 587), secure: process.env.BREVO_SMTP_SECURE === 'true', requireTLS: process.env.BREVO_SMTP_SECURE !== 'true', auth: { user: process.env.BREVO_SMTP_USER, pass: process.env.BREVO_SMTP_PASS }, connectionTimeout: 15000, socketTimeout: 30000 }) : null;
  const wa = process.env.MEMBERSHIP_WHATSAPP_ADAPTER ? require(path.resolve(process.env.MEMBERSHIP_WHATSAPP_ADAPTER)) : null;
  const Razorpay = backendRequire('razorpay');
  service = require('./index.cjs')({ mongoose: backendRequire('mongoose'), User: require(path.join(root, 'models/User')), Plan: require(path.join(root, 'models/Plan')), Category: require(path.join(root, 'models/Category')), Subcategory: require(path.join(root, 'models/Subcategory')),
    Coupon: require(path.join(root, 'models/Coupon')), razorpay: process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET ? new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET }) : null,
    razorpaySecret: process.env.RAZORPAY_KEY_SECRET, trial: config.trial, seller: config.seller,
    approvedWhatsAppTemplate: config.approvedWhatsAppTemplate, sendWhatsAppConfirmation: wa?.sendConfirmation,
    sendInvoice: transport ? async message => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.to || '')) throw Error('Registered customer email required.');
      await transport.sendMail({ from, to: message.to, subject: `Policy Bhandar payment confirmed - ${message.invoiceNumber}`, text: `Your payment has been verified and membership activated. Payment receipt ${message.invoiceNumber} is attached.`, messageId: `<${message.idempotencyKey}@${String(from).match(/@([^>\s]+)/)?.[1] || 'policybhandar.local'}>`, attachments: [{ filename: `${message.invoiceNumber}.pdf`, content: message.pdf, contentType: 'application/pdf' }] });
    } : undefined });
  return service;
};
exports.getSubscriptions = () => {
  if (subscriptions) return subscriptions;
  const root = path.resolve(__dirname, '..');
  const backendRequire = require('node:module').createRequire(path.join(root, 'package.json'));
  const Razorpay = backendRequire('razorpay');
  subscriptions = require('./subscriptions.cjs')({ mongoose: backendRequire('mongoose'), User: require(path.join(root, 'models/User')),
    service: exports.get(), razorpaySecret: process.env.RAZORPAY_KEY_SECRET,
    razorpay: process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET ? new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET }) : null });
  return subscriptions;
};
exports.router = () => {
  const root = path.resolve(__dirname, '..');
  const backendRequire = require('node:module').createRequire(path.join(root, 'package.json'));
  return require('./router.cjs')({ express: backendRequire('express'), protect: require(path.join(root, 'middlewares/auth')).protect,
    service: exports.get(), subscriptions: exports.getSubscriptions(), webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET });
};
exports.startWorker = () => {
  let busy = false;
  const tick = async () => { if (busy) return; busy = true; try { const s = exports.get(); for (let i = 0; i < 10; i++) { if (!await s.processOneWebhook(exports.getSubscriptions())) break; } await s.deliverOneInvoice(); await s.deliverOneWhatsApp(); } catch (_) { console.error('Membership worker needs attention; confirmation remains queued.'); } finally { busy = false; } };
  const timer = setInterval(tick, 30000); timer.unref(); return () => clearInterval(timer);
};
