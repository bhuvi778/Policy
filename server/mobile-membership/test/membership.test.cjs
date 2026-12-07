const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const createService = require('../index.cjs');
const express = require('express');
const createSubscriptions = require('../subscriptions.cjs');
const createRouter = require('../router.cjs');
let mongo, User, Plan, Category, Subcategory, Coupon, service, clock = Date.parse('2026-12-02T12:00:00Z');
const userId = '012345678901234567890001', otherId = '012345678901234567890002';
const planId = '012345678901234567890003', categoryId = '012345678901234567890004';
const secret = 'test-only-fixture-secret', DAY = 86400000;
let status = 'captured', paymentAmount = 118000, mailFail = false, waFail = false, mails = [], messages = [], serial = 0;
let subscriptionService, provider, attempts = [], subscription, invoices = [], recurringPayment, providerReads = 0, providerDown = false;
let httpServer, httpBase;
const now = () => clock;
const receipt = (order = 'order_fixture', pay = 'pay_fixture') => ({ razorpay_order_id: order, razorpay_payment_id: pay, razorpay_signature: crypto.createHmac('sha256', secret).update(`${order}|${pay}`).digest('hex') });
async function reset(extra = {}) {
  clock = Date.parse('2026-12-02T12:00:00Z'); status = 'captured'; paymentAmount = 118000; mailFail = false; waFail = false; mails = []; messages = [];
  attempts = []; invoices = []; providerReads = 0; providerDown = false;
  await Promise.all([User.deleteMany({}), service.models.Order.deleteMany({}), service.models.Receipt.deleteMany({}), service.models.WebhookJob.deleteMany({})]);
  await User.create({ _id: userId, name: 'पॉलिसी सलाहकार', email: 'fixture@example.test', mobile: '9000000000', role: 'Agent', isVerified: true, createdAt: new Date(clock - 1000), ...extra });
}
async function order(orderId = 'order_fixture', owner = userId) {
  await service.rememberOrder({ order: { id: orderId, amount: 118000, currency: 'INR' }, userId: owner, planId, selectedCategories: [categoryId], selectedAddons: [], subtotal: 1000 });
}
before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, instanceOpts: [{ launchTimeout: 60000 }] }); await mongoose.connect(mongo.getUri());
  const schema = new mongoose.Schema({ name: String, email: String, mobile: String, role: String, isVerified: Boolean, createdAt: Date, activePlan: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan' }, planExpiryDate: Date, subscriptionType: String, unlockedCategories: [mongoose.Schema.Types.ObjectId], purchasedAddons: [mongoose.Schema.Types.ObjectId], hasLeaderAccess: Boolean, downloadCount: Number, razorpaySubscriptionId: String, subscriptionStatus: String });
  require('../user-schema.cjs')(schema, mongoose); User = mongoose.model('User', schema);
  Plan = mongoose.model('Plan', new mongoose.Schema({ name: String, categoryCount: Number, validityDays: Number, dailyDownloadLimit: Number, isActive: Boolean }));
  Category = mongoose.model('Category', new mongoose.Schema({ name: String, isLeaderCategory: Boolean }));
  Subcategory = mongoose.model('Subcategory', new mongoose.Schema({ categoryId: mongoose.Schema.Types.ObjectId, parentSubcategoryId: mongoose.Schema.Types.ObjectId, isLeaderCategory: Boolean }));
  Coupon = mongoose.model('Coupon', new mongoose.Schema({ code: String, isActive: Boolean, currentUses: Number }));
  await Plan.create({ _id: planId, name: 'Fixture Membership', categoryCount: 1, validityDays: 30, dailyDownloadLimit: 5, isActive: true });
  await Category.create({ _id: categoryId, name: 'Motor' });
  provider = {
    orders: { fetchPayments: async reference => { providerReads++; if (providerDown) throw Error('provider offline'); return { items: attempts }; } },
    payments: { fetch: async paymentId => { if (recurringPayment?.id === paymentId) return recurringPayment; const orderId = paymentId.replace('pay_', 'order_'); return { id: paymentId, order_id: orderId, amount: paymentAmount, currency: 'INR', status, created_at: clock / 1000 }; } },
    plans: { fetch: async () => ({ item: { amount: 118000, currency: 'INR' } }) },
    subscriptions: { fetch: async () => subscription, cancel: async(ref,atEnd)=>{assert.equal(ref,'sub_fixture');assert.equal(atEnd,false);subscription={...subscription,status:'cancelled'};return subscription;} }, invoices: { all: async options => { assert.equal(options.subscription_id,'sub_fixture');return { items: invoices }; } },
  };
  service = createService({ mongoose, User, Plan, Category, Subcategory, Coupon, now, razorpaySecret: secret, trial: { enabled: true, eligibleAfter: '2026-12-01T00:00:00Z', dailyDownloadLimit: 5 }, seller: { name: 'Fixture Seller', email: 'seller@example.test' }, approvedWhatsAppTemplate: 'fixture_approved',
    razorpay: provider,
    sendInvoice: async message => { if (mailFail) throw Error('temporary SMTP outage'); mails.push(message); },
    sendWhatsAppConfirmation: async message => { if (waFail) throw Error('temporary provider outage'); messages.push(message); },
  });
  await Promise.all([User.init(), service.models.Order.init(), service.models.Receipt.init()]);
  subscriptionService = createSubscriptions({ mongoose, User, service, razorpay: provider, razorpaySecret: secret, now });
  const app = express();
  app.use('/payments',createRouter({express,service,subscriptions:subscriptionService,webhookSecret:'fixture-webhook-secret',protect:(req,res,next)=>{req.user={id:req.get('X-Test-User')||userId};next();}}));
  app.use(express.json());
  httpServer=app.listen(0,'127.0.0.1');await new Promise(resolve=>httpServer.once('listening',resolve));httpBase=`http://127.0.0.1:${httpServer.address().port}`;
}, { timeout: 180000 });
after(async () => { if(httpServer)await new Promise(resolve=>httpServer.close(resolve));await mongoose.disconnect(); if (mongo) await mongo.stop(); });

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

test('missed checkout callback reconciles a captured owned order exactly once across concurrent checks',async()=>{
  await reset();await order();attempts=[{id:'pay_recovered',order_id:'order_fixture',amount:118000,currency:'INR',status:'captured',created_at:clock/1000}];
  const results=await Promise.all(Array.from({length:8},()=>service.reconcileOrder(userId,'order_fixture')));
  assert.ok(results.every(x=>x.verified&&x.state==='paid'));assert.equal(await service.models.Receipt.countDocuments(),1);
  const expiry=+(await User.findById(userId).lean()).planExpiryDate;clock+=DAY;await service.reconcileOrder(userId,'order_fixture');assert.equal(+(await User.findById(userId).lean()).planExpiryDate,expiry);
});
test('recovery requires ownership, exact captured amount/currency and no refund',async()=>{
  await reset();await order();await assert.rejects(service.reconcileOrder(otherId,'order_fixture'),/belong/);assert.equal(providerReads,0);
  for(const extra of [{status:'authorized'},{status:'failed'},{amount:1},{currency:'USD'},{refunded:true},{amount_refunded:100}]){
    attempts=[{id:'pay_pending',order_id:'order_fixture',amount:118000,currency:'INR',status:'captured',...extra}];assert.equal((await service.reconcileOrder(userId,'order_fixture')).verified,false);
  }
  assert.equal(await service.models.Receipt.countDocuments(),0);assert.equal((await User.findById(userId).lean()).activePlan,undefined);
});
test('authenticated recovery route ignores client plan/amount claims and binds its response to the owned reference',async()=>{
  await reset();await order();attempts=[{id:'pay_route',order_id:'order_fixture',amount:118000,currency:'INR',status:'captured'}];
  let response=await fetch(httpBase+'/payments/reconcile',{method:'POST',headers:{'Content-Type':'application/json','X-Test-User':otherId},body:JSON.stringify({reference:'order_fixture'})});assert.equal(response.status,403);
  response=await fetch(httpBase+'/payments/reconcile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reference:'order_fixture',planId:'attacker',amount:1})});assert.equal(response.status,200);const body=await response.json();assert.equal(body.data.planId,planId);assert.equal(body.data.reference,'order_fixture');assert.equal(body.data.verified,true);
});
test('raw-body signature, durable webhook queue, provider outage retry and replay protection work together',async()=>{
  await reset();await order();const payload=JSON.stringify({event:'payment.captured',payload:{payment:{entity:{id:'pay_webhook',order_id:'order_fixture'}}}});
  const send=signature=>fetch(httpBase+'/payments/webhook',{method:'POST',headers:{'Content-Type':'application/json','X-Razorpay-Signature':signature,'X-Razorpay-Event-Id':'fixture-event'},body:payload});
  assert.equal((await send('0'.repeat(64))).status,400);assert.equal(await service.models.WebhookJob.countDocuments(),0);
  const signature=crypto.createHmac('sha256','fixture-webhook-secret').update(payload).digest('hex');assert.equal((await send(signature)).status,200);assert.equal((await send(signature)).status,200);assert.equal(await service.models.WebhookJob.countDocuments(),1);assert.equal(providerReads,0);
  providerDown=true;assert.equal(await service.processOneWebhook(subscriptionService),false);providerDown=false;clock+=3600000;
  attempts=[{id:'pay_webhook',order_id:'order_fixture',amount:118000,currency:'INR',status:'captured'}];assert.equal(await service.processOneWebhook(subscriptionService),true);assert.equal(await service.models.Receipt.countDocuments(),1);assert.equal(await service.processOneWebhook(subscriptionService),false);
});

async function setupSubscription(){
  const start=await subscriptionService.reserveTrial(userId);
  subscription={id:'sub_fixture',plan_id:'plan_provider',status:'created',start_at:start};
  await subscriptionService.remember({subscription,userId,planId,selectedCategories:[categoryId],selectedAddons:[],subtotal:1000,discountAmount:0});return start*1000;
}
test('Autopay authorisation grants only the remaining 15-day trial, not an uncharged paid month',async()=>{
  await reset();const end=await setupSubscription();await assert.rejects(subscriptionService.reserveTrial(userId),/already/);
  subscription.status='authenticated';const body={razorpay_subscription_id:'sub_fixture',razorpay_payment_id:'pay_auth'};body.razorpay_signature=crypto.createHmac('sha256',secret).update('pay_auth|sub_fixture').digest('hex');
  await subscriptionService.verify(userId,body);assert.equal(+(await User.findById(userId).lean()).planExpiryDate,end);assert.equal(await service.models.Receipt.countDocuments(),0);
  clock+=DAY;await subscriptionService.reconcile(userId,'sub_fixture');assert.equal(+(await User.findById(userId).lean()).planExpiryDate,end);
  clock=end;assert.equal((await subscriptionService.reconcile(userId,'sub_fixture')).verified,false);await assert.rejects(service.assertMaterialAccess(userId,{categoryId}),/ended/);
});
test('an existing registration trial is not extended by starting Autopay later',async()=>{
  await reset();await service.profileCompleted(userId,{});const end=+(await User.findById(userId).lean()).trial.endsAt;clock+=5*DAY;assert.equal(await setupSubscription(),end);
});
test('wrong subscription owner, forged signature and unauthorised mandate never activate trial',async()=>{
  await reset();await setupSubscription();await assert.rejects(subscriptionService.reconcile(otherId,'sub_fixture'),/belong/);
  await assert.rejects(subscriptionService.verify(userId,{razorpay_subscription_id:'sub_fixture',razorpay_payment_id:'pay_auth',razorpay_signature:'0'.repeat(64)}),/signature/);
  assert.equal((await subscriptionService.reconcile(userId,'sub_fixture')).verified,false);assert.equal((await User.findById(userId).lean()).activePlan,undefined);
});
test('a captured recurring invoice activates the real billing period once; cancellation preserves paid access until expiry',async()=>{
  await reset();const start=await setupSubscription();subscription.status='authenticated';await subscriptionService.reconcile(userId,'sub_fixture');clock=start+1000;
  subscription={...subscription,status:'active',current_start:start/1000,current_end:(start+30*DAY)/1000};
  recurringPayment={id:'pay_cycle',invoice_id:'inv_cycle',amount:118000,currency:'INR',status:'captured',created_at:clock/1000};
  invoices=[{id:'inv_cycle',subscription_id:'sub_fixture',status:'paid',payment_id:'pay_cycle',paid_at:clock/1000,billing_end:subscription.current_end}];
  assert.equal((await subscriptionService.reconcile(userId,'sub_fixture')).state,'subscription_active');assert.equal(+(await User.findById(userId).lean()).planExpiryDate,start+30*DAY);
  subscription.status='cancelled';await subscriptionService.reconcile(userId,'sub_fixture');assert.equal(await service.models.Receipt.countDocuments(),1);await service.assertMaterialAccess(userId,{categoryId});
});
test('old paid invoices cannot unlock a later unpaid recurring period',async()=>{
  await reset();const start=await setupSubscription();clock=start+31*DAY;
  subscription={...subscription,status:'halted',current_start:start/1000+30*86400,current_end:start/1000+60*86400};
  recurringPayment={id:'pay_old',invoice_id:'inv_old',amount:118000,currency:'INR',status:'captured'};invoices=[{id:'inv_old',subscription_id:'sub_fixture',status:'paid',payment_id:'pay_old',paid_at:start/1000+10}];
  assert.equal((await subscriptionService.reconcile(userId,'sub_fixture')).verified,false);assert.equal(await service.models.Receipt.countDocuments(),0);
});
test('active Autopay blocks a separate Buy Now debit until explicit cancellation, without shortening existing access',async()=>{
  await reset();const end=await setupSubscription();subscription.status='authenticated';await subscriptionService.reconcile(userId,'sub_fixture');
  await assert.rejects(subscriptionService.assertCanBuyOnce(userId),/Autopay/);
  const response=await fetch(httpBase+'/payments/cancel-autopay',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(response.status,200);
  await subscriptionService.assertCanBuyOnce(userId);assert.equal(+(await User.findById(userId).lean()).planExpiryDate,end);await assert.rejects(subscriptionService.reserveTrial(userId),/already/);
});
test('an unused cancelled mandate can be replaced, but ambiguous provider creation failures keep the safety lock',async()=>{
  await reset();await setupSubscription();await subscriptionService.cancel(userId);assert.equal((await User.findById(userId).lean()).autopaySetupLocked,false);
  await subscriptionService.reserveTrial(userId);await subscriptionService.releaseRejectedTrial(userId,Error('network timeout'));assert.equal((await User.findById(userId).lean()).autopaySetupLocked,true);
  await subscriptionService.releaseRejectedTrial(userId,{statusCode:400});assert.equal((await User.findById(userId).lean()).autopaySetupLocked,false);
});
test('delayed recurring charge records its receipt without shortening a newer admin extension',async()=>{
  await reset();const start=await setupSubscription();clock=start+1000;
  subscription={...subscription,status:'active',current_start:start/1000,current_end:(start+30*DAY)/1000};
  const extended=clock+365*DAY;await User.updateOne({_id:userId},{$set:{activePlan:planId,planExpiryDate:new Date(extended),unlockedCategories:[categoryId]}});
  recurringPayment={id:'pay_delayed',invoice_id:'inv_delayed',amount:118000,currency:'INR',status:'captured'};invoices=[{id:'inv_delayed',subscription_id:'sub_fixture',status:'paid',payment_id:'pay_delayed',billing_end:subscription.current_end,paid_at:clock/1000}];
  await subscriptionService.reconcile(userId,'sub_fixture');assert.equal(+(await User.findById(userId).lean()).planExpiryDate,extended);assert.equal(await service.models.Receipt.countDocuments(),1);
});
