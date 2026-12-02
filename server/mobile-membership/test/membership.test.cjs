const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const createService = require('../index.cjs');
let mongo, User, Plan, Category, Subcategory, Coupon, service, clock = Date.parse('2026-12-02T12:00:00Z');
const userId = '012345678901234567890001', otherId = '012345678901234567890002';
const planId = '012345678901234567890003', categoryId = '012345678901234567890004';
const secret = 'test-only-fixture-secret', DAY = 86400000;
let status = 'captured', paymentAmount = 118000, mailFail = false, waFail = false, mails = [], messages = [], serial = 0;
const now = () => clock;
const receipt = (order = 'order_fixture', pay = 'pay_fixture') => ({ razorpay_order_id: order, razorpay_payment_id: pay, razorpay_signature: crypto.createHmac('sha256', secret).update(`${order}|${pay}`).digest('hex') });
async function reset(extra = {}) {
  clock = Date.parse('2026-12-02T12:00:00Z'); status = 'captured'; paymentAmount = 118000; mailFail = false; waFail = false; mails = []; messages = [];
  await Promise.all([User.deleteMany({}), service.models.Order.deleteMany({}), service.models.Receipt.deleteMany({})]);
  await User.create({ _id: userId, name: 'पॉलिसी सलाहकार', email: 'fixture@example.test', mobile: '9000000000', role: 'Agent', isVerified: true, createdAt: new Date(clock - 1000), ...extra });
}
async function order(orderId = 'order_fixture', owner = userId) {
  await service.rememberOrder({ order: { id: orderId, amount: 118000, currency: 'INR' }, userId: owner, planId, selectedCategories: [categoryId], selectedAddons: [], subtotal: 1000 });
}
before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, instanceOpts: [{ launchTimeout: 60000 }] }); await mongoose.connect(mongo.getUri());
  const schema = new mongoose.Schema({ name: String, email: String, mobile: String, role: String, isVerified: Boolean, createdAt: Date, activePlan: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan' }, planExpiryDate: Date, subscriptionType: String, unlockedCategories: [mongoose.Schema.Types.ObjectId], purchasedAddons: [mongoose.Schema.Types.ObjectId], hasLeaderAccess: Boolean, downloadCount: Number });
  require('../user-schema.cjs')(schema, mongoose); User = mongoose.model('User', schema);
  Plan = mongoose.model('Plan', new mongoose.Schema({ name: String, categoryCount: Number, validityDays: Number, dailyDownloadLimit: Number, isActive: Boolean }));
  Category = mongoose.model('Category', new mongoose.Schema({ name: String, isLeaderCategory: Boolean }));
  Subcategory = mongoose.model('Subcategory', new mongoose.Schema({ categoryId: mongoose.Schema.Types.ObjectId, parentSubcategoryId: mongoose.Schema.Types.ObjectId, isLeaderCategory: Boolean }));
  Coupon = mongoose.model('Coupon', new mongoose.Schema({ code: String, isActive: Boolean, currentUses: Number }));
  await Plan.create({ _id: planId, name: 'Fixture Membership', categoryCount: 1, validityDays: 30, dailyDownloadLimit: 5, isActive: true });
  await Category.create({ _id: categoryId, name: 'Motor' });
  service = createService({ mongoose, User, Plan, Category, Subcategory, Coupon, now, razorpaySecret: secret, trial: { enabled: true, eligibleAfter: '2026-12-01T00:00:00Z', dailyDownloadLimit: 5 }, seller: { name: 'Fixture Seller', email: 'seller@example.test' }, approvedWhatsAppTemplate: 'fixture_approved',
    razorpay: { payments: { fetch: async paymentId => { const orderId = paymentId.replace('pay_', 'order_'); return { id: paymentId, order_id: orderId, amount: paymentAmount, currency: 'INR', status, created_at: clock / 1000 }; } } },
    sendInvoice: async message => { if (mailFail) throw Error('temporary SMTP outage'); mails.push(message); },
    sendWhatsAppConfirmation: async message => { if (waFail) throw Error('temporary provider outage'); messages.push(message); },
  });
  await Promise.all([User.init(), service.models.Order.init(), service.models.Receipt.init()]);
}, { timeout: 180000 });
after(async () => { await mongoose.disconnect(); if (mongo) await mongo.stop(); });

test('verified new profile without LIC receives exactly one 15-day trial under concurrent retries', async () => {
  await reset(); await service.profileCompleted(userId, { name: 'Advisor', pinCode: '110001', dob: '01-01-1990' });
  const initial = (await User.findById(userId).lean()).trial;
  assert.equal(+initial.endsAt - +initial.startsAt, 15 * DAY);
  clock += DAY; await Promise.all(Array.from({ length: 8 }, () => service.grantRegistrationTrial(userId)));
  assert.equal(+(await User.findById(userId).lean()).trial.endsAt, +initial.endsAt);
  assert.equal((await User.findById(userId).lean()).licBranch, '');
});
test('unverified, old, paid and profile-edit-only accounts cannot acquire a new trial', async () => {
  for (const extra of [{ isVerified: false }, { createdAt: new Date('2020-01-01') }, { activePlan: planId }, { lastPaidMembershipAt: new Date(clock) }]) {
    await reset(extra); if (extra.isVerified === false) await assert.rejects(service.profileCompleted(userId, {}), /OTP/); else { await service.profileCompleted(userId, {}); assert.equal((await User.findById(userId).lean()).trial, undefined); }
  }
  await reset(); await service.profileCompleted(userId, { dob: '01-02-1990' }, { markComplete: false }); assert.equal((await User.findById(userId).lean()).trial, undefined);
});
test('day-15 boundary locks expired trial and atomic daily quota admits only five racing downloads', async () => {
  await reset(); await service.profileCompleted(userId, {});
  const attempts = await Promise.allSettled(Array.from({ length: 10 }, () => service.assertMaterialAccess(userId, { categoryId })));
  assert.equal(attempts.filter(x => x.status === 'fulfilled').length, 5);
  clock += DAY; await service.assertMaterialAccess(userId, { categoryId }); assert.equal((await User.findById(userId).lean()).downloadCount, 1);
  clock += 14 * DAY; await assert.rejects(service.assertMaterialAccess(userId, { categoryId }), /ended/);
});
test('owned captured payment activates, converts trial and replay never extends twice', async () => {
  await reset(); await service.profileCompleted(userId, {}); await order();
  await Promise.all([service.verifyAndActivate(userId, receipt()), service.verifyAndActivate(userId, receipt())]);
  let user = await User.findById(userId).lean(); const expiry = +user.planExpiryDate;
  assert.equal(String(user.activePlan), planId); assert.equal(user.trial.status, 'converted');
  assert.equal(await service.models.Receipt.countDocuments(), 1);
  clock += DAY; await service.verifyAndActivate(userId, { ...receipt(), planId: 'attacker-selected-plan' });
  user = await User.findById(userId).lean(); assert.equal(+user.planExpiryDate, expiry);
  await order('order_renewal'); await service.verifyAndActivate(userId, receipt('order_renewal', 'pay_renewal'));
  assert.equal(+(await User.findById(userId).lean()).planExpiryDate, expiry + 30 * DAY);
});
test('pending, failed, incorrect amount/signature and another account never unlock paid access', async () => {
  await reset(); await User.create({ _id: otherId }); await order();
  for (const state of ['authorized', 'failed']) { status = state; await assert.rejects(service.verifyAndActivate(userId, receipt()), /pending/); }
  status = 'captured'; paymentAmount = 1; await assert.rejects(service.verifyAndActivate(userId, receipt()), /match/); paymentAmount = 118000;
  await assert.rejects(service.verifyAndActivate(otherId, receipt()), /belong/);
  await assert.rejects(service.verifyAndActivate(userId, { ...receipt(), razorpay_signature: '0'.repeat(64) }), /signature/);
  assert.equal((await User.findById(userId).lean()).activePlan, undefined); assert.equal(await service.models.Receipt.countDocuments(), 0);
});
test('invoice failures retry independently, Hindi PDF generates, and no consent means no WhatsApp', async () => {
  await reset(); await order(); await service.verifyAndActivate(userId, receipt());
  mailFail = true; assert.equal(await service.deliverOneInvoice(), false);
  assert.equal(String((await User.findById(userId).lean()).activePlan), planId);
  clock += 3600000; mailFail = false; assert.equal(await service.deliverOneInvoice(), true);
  assert.equal(mails.length, 1); assert.ok(mails[0].pdf.subarray(0, 4).equals(Buffer.from('%PDF')));
  await service.deliverOneInvoice(); await service.deliverOneWhatsApp(); assert.equal(mails.length, 1); assert.equal(messages.length, 0);
});
test('consented WhatsApp retries separately and revocation stops pending delivery', async () => {
  await reset({ membershipWhatsAppConsent: true }); await order(); await service.verifyAndActivate(userId, receipt());
  await service.deliverOneInvoice(); waFail = true; await service.deliverOneWhatsApp(); assert.equal(mails.length, 1);
  clock += 300001; waFail = false; assert.equal(await service.deliverOneWhatsApp(), true); assert.equal(messages.length, 1);
  await order('order_consent'); await service.verifyAndActivate(userId, receipt('order_consent', 'pay_consent'));
  await User.updateOne({ _id: userId }, { $set: { membershipWhatsAppConsent: false } });
  await service.deliverOneWhatsApp(); assert.equal(messages.length, 1);
});
test('admin-assigned unexpired plan retains access; expired assignment is locked', async () => {
  await reset({ activePlan: planId, planExpiryDate: new Date(clock + DAY), unlockedCategories: [categoryId] });
  await service.assertMaterialAccess(userId, { categoryId }); clock = +(await User.findById(userId).lean()).planExpiryDate;
  await assert.rejects(service.assertMaterialAccess(userId, { categoryId }), /ended/);
});
test('coupon use is counted once and the purchased validity is bound to the order', async () => {
  await reset(); const coupon = await Coupon.create({ code: 'FIXTURE', isActive: true, currentUses: 0 });
  await service.rememberOrder({ order: { id: 'order_coupon', amount: 118000, currency: 'INR' }, userId, planId, selectedCategories: [categoryId], subtotal: 1000, discountAmount: 100, couponCode: 'fixture' });
  await Plan.updateOne({ _id: planId }, { $set: { validityDays: 365 } });
  try {
    await service.verifyAndActivate(userId, receipt('order_coupon', 'pay_coupon')); await service.verifyAndActivate(userId, receipt('order_coupon', 'pay_coupon'));
    assert.equal(+(await User.findById(userId).lean()).planExpiryDate, clock + 30 * DAY);
    assert.equal((await Coupon.findById(coupon._id).lean()).currentUses, 1);
  } finally { await Plan.updateOne({ _id: planId }, { $set: { validityDays: 30 } }); }
});
test('malformed and nonexistent category selections are rejected before saving an order', async () => {
  await reset();
  for (const selectedCategories of ['not-an-array', [], ['not-an-id'], ['012345678901234567890099']]) {
    await assert.rejects(service.rememberOrder({ order: { id: `order_bad${++serial}`, amount: 118000, currency: 'INR' }, userId, planId, selectedCategories }), /category|categories/i);
  }
  assert.equal(await service.models.Order.countDocuments(), 0);
});
