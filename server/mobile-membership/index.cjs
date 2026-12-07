const crypto = require('node:crypto');
const { createInvoicePdf } = require('./invoice.cjs');
const fail = (status, message) => Object.assign(new Error(message), { status });
const id = value => String(value?._id || value || '');
const DAY = 86400000;
const liveTrial = (user, now = Date.now()) => user?.trial?.granted === true && user.trial.status === 'active' && !!user.trial.startsAt && !!user.trial.endsAt && +new Date(user.trial.startsAt) <= now && +new Date(user.trial.endsAt) > now && +new Date(user.trial.endsAt) > +new Date(user.trial.startsAt);
const livePaid = (user, now = Date.now()) => !!user?.activePlan && (!user.planExpiryDate || +new Date(user.planExpiryDate) > now);

module.exports = function createMembershipService({ mongoose, User, Plan, Category, Subcategory, Coupon, razorpay, razorpaySecret, trial = {}, seller = {}, sendInvoice, sendWhatsAppConfirmation, approvedWhatsAppTemplate, now = Date.now }) {
  if (!User.schema.path('trial') || !User.schema.path('profileCompletedAt')) throw Error('Install membership User fields before compiling the User model.');
  const schema = mongoose.Schema;
  const Order = mongoose.models.MobileMembershipOrder || mongoose.model('MobileMembershipOrder', new schema({
    _id: String, userId: { type: schema.Types.ObjectId, required: true }, planId: schema.Types.ObjectId,
    amount: Number, currency: String, selectedCategories: [schema.Types.ObjectId], selectedAddons: [schema.Types.ObjectId],
    subtotalPaise: Number, discountPaise: Number, couponId: schema.Types.ObjectId, validityDays: Number, planName: String, isLeaderIncluded: Boolean, createdAt: Date,
    mode: String, providerPlanId: String, startsAt: Date, trialAppliedAt: Date, couponCountedAt: Date,
  }));
  const Receipt = mongoose.models.MobileMembershipReceipt || mongoose.model('MobileMembershipReceipt', new schema({
    _id: String, userId: { type: schema.Types.ObjectId, required: true }, orderId: String, planId: schema.Types.ObjectId,
    planName: String, amount: Number, currency: String, capturedAt: Date, expiresAt: Date,
    invoiceNumber: { type: String, unique: true }, customerName: String, customerEmail: String, customerMobile: String,
    subtotalPaise: Number, invoiceState: { type: String, default: 'pending' }, invoiceSentAt: Date,
    invoiceLeaseUntil: Date, invoiceAttempts: { type: Number, default: 0 }, invoiceNextAttemptAt: Date,
    whatsAppState: String, whatsAppLeaseUntil: Date,
  }, { timestamps: true }));
  const WebhookJob = mongoose.models.MobilePaymentWebhook || mongoose.model('MobilePaymentWebhook', new schema({
    _id: String, reference: String, subscription: Boolean,
    state: { type: String, default: 'pending' }, leaseUntil: Date,
    attempts: { type: Number, default: 0 }, nextAttemptAt: Date,
  }, { timestamps: true }));
  let initialization;
  const ready = () => initialization ||= Promise.all([Order.init(), Receipt.init(), WebhookJob.init()]).catch(error => { initialization = null; throw error; });

  async function profileCompleted(userId, body = {}, { markComplete = true } = {}) {
    const user = await User.findById(userId);
    if (!user || !user.isVerified) throw fail(403, 'Complete OTP verification first.');
    if (typeof body.name === 'string' && body.name.trim()) user.name = body.name.trim().slice(0, 120);
    if (typeof body.dob === 'string') user.dob = body.dob.trim().slice(0, 32);
    if (body.pinCode !== undefined) {
      if (!/^\d{6}$/.test(String(body.pinCode)) && !(markComplete === false && body.pinCode === '')) throw fail(400, 'Pin Code must be 6 digits.');
      user.pinCode = String(body.pinCode);
    }
    if (typeof body.licBranch === 'string') user.licBranch = body.licBranch.trim().slice(0, 120);
    if (body.membershipWhatsAppConsent === true || body.membershipWhatsAppConsent === 'true') {
      user.membershipWhatsAppConsent = true; user.membershipWhatsAppConsentAt = new Date(now());
    } else if (body.membershipWhatsAppConsent === false || body.membershipWhatsAppConsent === 'false') user.membershipWhatsAppConsent = false;
    if (markComplete) user.profileCompletedAt ||= new Date(now());
    await user.save();
    return markComplete ? grantRegistrationTrial(userId) : null;
  }

  async function grantRegistrationTrial(userId) {
    const cutoff = Date.parse(trial.eligibleAfter || '');
    const limit = Number(trial.dailyDownloadLimit);
    if (trial.enabled !== true || !Number.isFinite(cutoff) || !Number.isSafeInteger(limit) || limit <= 0) return null;
    const start = new Date(now());
    const granted = await User.findOneAndUpdate({ _id: userId, isVerified: true, role: { $in: ['Agent', 'Leader'] },
      createdAt: { $gte: new Date(cutoff) }, profileCompletedAt: { $ne: null },
      'trial.granted': { $ne: true }, activePlan: null, lastPaidMembershipAt: null,
    }, { $set: { trial: { granted: true, status: 'active', startsAt: start, endsAt: new Date(+start + 15 * DAY), dailyDownloadLimit: limit } } }, { returnDocument: 'after' }).lean();
    return granted?.trial || (await User.findById(userId).lean())?.trial || null;
  }

  async function rememberOrder({ order, userId, planId, selectedCategories = [], selectedAddons = [], subtotal, discountAmount = 0, couponCode, mode = 'direct', providerPlanId, startsAt }) {
    await ready();
    const plan = await Plan.findById(planId).lean();
    if (!plan || plan.isActive === false) throw fail(400, 'This plan is not available.');
    if (!(mode === 'trial' ? /^sub_[A-Za-z0-9]+$/ : /^order_[A-Za-z0-9]+$/).test(order?.id || '') || !Number.isSafeInteger(order.amount) || order.amount <= 0) throw fail(503, 'The payment order could not be confirmed.');
    if (!Array.isArray(selectedCategories) || !Array.isArray(selectedAddons)) throw fail(400, 'Invalid category selection.');
    const categories = [...new Set(selectedCategories.map(String))];
    const addons = [...new Set(selectedAddons.map(String))];
    if (plan.name !== 'All Free' && categories.length !== Number(plan.categoryCount || 1)) throw fail(400, 'Select the categories included in this plan.');
    if (categories.length > 100 || addons.length > 100) throw fail(400, 'Invalid category selection.');
    const selected = [...categories, ...addons];
    if (selected.some(value => !/^[0-9a-f]{24}$/i.test(value))) throw fail(400, 'Invalid category selection.');
    const [cats, subs] = await Promise.all([Category.find({ _id: { $in: selected } }).lean(), Subcategory.find({ _id: { $in: selected } }).lean()]);
    const found = new Set([...cats, ...subs].map(record => id(record._id)));
    if (selected.some(value => !found.has(value))) throw fail(400, 'A selected category is unavailable.');
    const coupon = Coupon && discountAmount > 0 && typeof couponCode === 'string' ? await Coupon.findOne({ code: couponCode.toUpperCase(), isActive: true }).lean() : null;
    const saved = await Order.findOneAndUpdate({ _id: order.id }, { $setOnInsert: { userId, planId, amount: order.amount, currency: order.currency || 'INR', selectedCategories: categories, selectedAddons: addons,
      subtotalPaise: Number.isFinite(subtotal) ? Math.round(subtotal * 100) : order.amount, discountPaise: Math.round(discountAmount * 100), couponId: coupon?._id, validityDays: plan.validityDays, planName: plan.name, isLeaderIncluded: plan.isLeaderIncluded === true, createdAt: new Date(now()), mode, providerPlanId, startsAt } }, { upsert: true, returnDocument: 'after' }).lean();
    if (id(saved.userId) !== id(userId)) throw fail(403, 'This order belongs to another account.');
    return saved;
  }

  async function verifyAndActivate(userId, body) {
    await ready();
    const order = await Order.findById(body.razorpay_order_id).lean();
    if (!order || id(order.userId) !== id(userId)) throw fail(403, 'This payment order does not belong to your account.');
    if (!razorpaySecret || !razorpay?.payments?.fetch || !/^pay_[A-Za-z0-9]+$/.test(body.razorpay_payment_id || '') || !/^[0-9a-f]{64}$/i.test(body.razorpay_signature || '')) throw fail(400, 'Payment confirmation is incomplete.');
    const digest = crypto.createHmac('sha256', razorpaySecret).update(`${order._id}|${body.razorpay_payment_id}`).digest();
    if (!crypto.timingSafeEqual(digest, Buffer.from(body.razorpay_signature, 'hex'))) throw fail(400, 'Payment signature could not be verified.');
    const payment = await razorpay.payments.fetch(body.razorpay_payment_id);
    if (payment.id !== body.razorpay_payment_id || payment.order_id !== order._id || payment.amount !== order.amount || payment.currency !== order.currency) throw fail(400, 'Payment details do not match this order.');
    if (payment.status !== 'captured') throw fail(409, 'Payment capture is pending. Check status before paying again.');
    return activateCaptured(userId, order, payment);
  }

  async function activateCaptured(userId, order, payment, options = {}) {
    if (payment.order_id !== order._id && !options.subscriptionId) throw fail(400, 'Payment order mismatch.');
    if (payment.amount !== order.amount || payment.currency !== order.currency || payment.status !== 'captured' || payment.refunded || payment.amount_refunded > 0) throw fail(409, 'The full payment has not been captured.');
    // MongoDB replica-set transactions keep receipt, entitlement and invoice
    // scheduling atomic. No emails or provider writes happen in a transaction.
    await mongoose.connection.transaction(async session => {
      const previous = await Receipt.findById(payment.id).session(session);
      if (previous) { if (id(previous.userId) !== id(userId)) throw fail(403, 'This payment belongs to another account.'); return; }
      const user = await User.findById(userId).session(session);
      const plan = await Plan.findById(order.planId).session(session);
      if (!user || !plan) throw fail(409, 'Payment received; membership confirmation needs a retry.');
      const days = Number(order.validityDays);
      if (!Number.isSafeInteger(days) || days <= 0) throw fail(503, 'The purchased plan has invalid validity.');
      const currentExpiry = +new Date(user.planExpiryDate || 0);
      const base = id(user.activePlan) === id(plan._id) && currentExpiry > now() ? currentExpiry : now();
      const expiresAt = options.expiresAt ? new Date(options.expiresAt) : new Date(base + days * DAY);
      if (!Number.isFinite(+expiresAt) || +expiresAt <= now()) throw fail(409, 'This billing period has ended.');
      const alreadyCovered = user.activePlan && (!user.planExpiryDate || currentExpiry > now());
      const replaceEntitlement = !options.subscriptionId || !alreadyCovered ||
        (id(user.activePlan) === id(plan._id) && user.planExpiryDate && currentExpiry < +expiresAt);
      // A delayed old recurring event must not shorten an admin extension,
      // lifetime access, or replace a different currently active paid plan.
      if (replaceEntitlement) {
        user.activePlan = plan._id; user.planExpiryDate = expiresAt; user.subscriptionType = order.planName;
        user.unlockedCategories = order.selectedCategories;
        user.purchasedAddons = [...new Set([...(user.purchasedAddons || []).map(id), ...order.selectedAddons.map(id)])];
        user.hasLeaderAccess = order.isLeaderIncluded === true;
        if (options.subscriptionId) { user.razorpaySubscriptionId = options.subscriptionId; user.subscriptionStatus = 'active'; }
      }
      user.lastPaidMembershipAt = new Date(now());
      if (user.trial?.granted) user.trial.status = 'converted';
      await user.save({ session });
      if (Coupon && order.couponId) {
        const claimed = await Order.updateOne({ _id: order._id, couponCountedAt: null }, { $set: { couponCountedAt: new Date(now()) } }, { session });
        if (claimed.modifiedCount) await Coupon.updateOne({ _id: order.couponId }, { $inc: { currentUses: 1 } }, { session });
      }
      await Receipt.create([{ _id: payment.id, userId, orderId: order._id, planId: plan._id, planName: order.planName, amount: payment.amount, currency: payment.currency,
        capturedAt: new Date((payment.created_at || Math.floor(now() / 1000)) * 1000), expiresAt,
        invoiceNumber: `PB-${payment.id.replace(/^pay_/, '')}`, customerName: user.name, customerEmail: user.email, customerMobile: user.mobile,
        subtotalPaise: order.subtotalPaise, invoiceState: 'pending', whatsAppState: user.membershipWhatsAppConsent && approvedWhatsAppTemplate ? 'pending' : 'not_requested' }], { session });
    });
    return { success: true, invoiceStatus: (await Receipt.findById(payment.id).lean()).invoiceState, paymentId: payment.id };
  }

  const reconciliations = new Map();
  async function reconcileOrder(userId, reference) {
    await ready();
    if (!/^order_[A-Za-z0-9]+$/.test(reference || '')) throw fail(400, 'Invalid order reference.');
    const order = await Order.findById(reference).lean();
    if (!order || id(order.userId) !== id(userId)) throw fail(403, 'This payment order does not belong to your account.');
    const perform = async () => {
      const existing = await Receipt.findOne({ orderId: reference }).lean();
      if (existing) return { state: 'paid', verified: true, reference, planId: id(order.planId), paymentId: existing._id };
      if (!razorpay?.orders?.fetchPayments) throw fail(503, 'Payment status is temporarily unavailable.');
      const result = await razorpay.orders.fetchPayments(reference);
      if (!Array.isArray(result?.items)) throw fail(503, 'Payment provider returned an incomplete status.');
      const captured = result.items.find(p => p.order_id === reference && p.status === 'captured' && p.amount === order.amount && p.currency === order.currency && !p.refunded && !p.amount_refunded);
      if (captured) {
        await activateCaptured(userId, order, captured);
        return { state: 'paid', verified: true, reference, planId: id(order.planId), paymentId: captured.id };
      }
      // Failed attempts do not make a later authorisation impossible. Keep the
      // same owned order open; the client can resume it rather than charge again.
      return { state: result.items.length ? 'pending' : 'created', verified: false, reference, planId: id(order.planId) };
    };
    if (!reconciliations.has(reference)) {
      const task = perform(); reconciliations.set(reference, task);
      task.finally(() => reconciliations.delete(reference)).catch(() => {});
    }
    return reconciliations.get(reference);
  }

  async function enqueueWebhook(eventId, reference, subscription) {
    await ready();
    if (!/^(order_|sub_)[A-Za-z0-9]+$/.test(reference || '')) return;
    await WebhookJob.updateOne({ _id: eventId }, { $setOnInsert: { reference, subscription: !!subscription, state: 'pending' } }, { upsert: true });
  }
  async function processOneWebhook(subscriptionService) {
    await ready();
    const current = new Date(now());
    const job = await WebhookJob.findOneAndUpdate({ state: { $in: ['pending', 'processing'] }, $and: [
      { $or: [{ leaseUntil: null }, { leaseUntil: { $lte: current } }] }, { $or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: current } }] },
    ] }, { $set: { state: 'processing', leaseUntil: new Date(now() + 300000) }, $inc: { attempts: 1 } }, { returnDocument: 'after' }).lean();
    if (!job) return false;
    try {
      const order = await Order.findById(job.reference).lean();
      if (order) {
        if (job.subscription) await subscriptionService.reconcile(order.userId, order._id);
        else await reconcileOrder(order.userId, order._id);
      }
      await WebhookJob.updateOne({ _id: job._id }, { $set: { state: order ? 'done' : 'unknown_order', leaseUntil: null } });
      return true;
    } catch (_) {
      await WebhookJob.updateOne({ _id: job._id }, { $set: { state: 'pending', leaseUntil: null, nextAttemptAt: new Date(now() + Math.min(3600000, 30000 * 2 ** Math.min(job.attempts, 7))) } });
      return false;
    }
  }

  async function assertMaterialAccess(userId, material) {
    const user = await User.findById(id(userId)).populate('activePlan').lean();
    if (!user) throw fail(401, 'Please sign in again.');
    if (['SuperAdmin', 'SubAdmin'].includes(user.role)) return;
    const paid = livePaid(user, now()), trialActive = !paid && liveTrial(user, now());
    if (!paid && !trialActive) throw fail(403, 'Your membership or free trial has ended. Choose a plan to download.');
    if (paid && user.activePlan.name !== 'All Free') {
      const ancestors = new Set([id(material.categoryId), id(material.subcategoryId)].filter(Boolean));
      const category = material.categoryId ? await Category.findById(id(material.categoryId)).lean() : null;
      let leader = category?.isLeaderCategory === true;
      let next = id(material.subcategoryId);
      for (let depth = 0; next && depth < 20; depth++) {
        const sub = await Subcategory.findById(next).lean();
        if (sub?.isLeaderCategory) leader = true;
        const parent = id(sub?.parentSubcategoryId || sub?.parentId);
        if (!parent || ancestors.has(parent)) break;
        ancestors.add(parent); next = parent;
      }
      const allowed = [...(user.unlockedCategories || []), ...(user.purchasedAddons || []), ...(user.activePlan.allowedCategories || []), ...(user.activePlan.allowedSubcategories || [])].map(id);
      if (leader ? !user.hasLeaderAccess : !allowed.some(value => ancestors.has(value))) throw fail(403, 'This category is not included in your plan.');
    }
    const limit = trialActive ? user.trial.dailyDownloadLimit : user.activePlan.dailyDownloadLimit;
    if (limit === -1 || (paid && user.activePlan.name === 'All Free')) return;
    if (!Number.isSafeInteger(limit) || limit <= 0) throw fail(403, 'Your download allowance is unavailable.');
    const day = new Date(now()).toISOString().slice(0, 10);
    const entitlement = trialActive ? { 'trial.status': 'active', 'trial.endsAt': { $gt: new Date(now()) }, activePlan: null }
      : { activePlan: user.activePlan._id, ...(user.planExpiryDate ? { planExpiryDate: { $gt: new Date(now()) } } : {}) };
    const result = await User.updateOne({ _id: user._id, ...entitlement, $expr: { $lt: [{ $cond: [{ $eq: ['$downloadUsageDate', day] }, { $ifNull: ['$downloadCount', 0] }, 0] }, limit] } }, [{ $set: { downloadCount: { $add: [{ $cond: [{ $eq: ['$downloadUsageDate', day] }, { $ifNull: ['$downloadCount', 0] }, 0] }, 1] }, downloadUsageDate: day } }], { updatePipeline: true });
    if (!result.matchedCount) throw fail(403, `Daily download limit reached (${limit}).`);
  }

  async function deliverOneInvoice() {
    if (!sendInvoice || !seller.name || !seller.email) return false;
    await ready();
    const current = new Date(now());
    const receipt = await Receipt.findOneAndUpdate({ invoiceState: { $in: ['pending', 'processing'] },
      $and: [{ $or: [{ invoiceLeaseUntil: null }, { invoiceLeaseUntil: { $lte: current } }] }, { $or: [{ invoiceNextAttemptAt: null }, { invoiceNextAttemptAt: { $lte: current } }] }] },
    { $set: { invoiceState: 'processing', invoiceLeaseUntil: new Date(now() + 300000) }, $inc: { invoiceAttempts: 1 } }, { returnDocument: 'after' }).lean();
    if (!receipt) return false;
    try {
      const pdf = await createInvoicePdf(receipt, seller);
      await sendInvoice({ to: receipt.customerEmail, invoiceNumber: receipt.invoiceNumber, pdf, idempotencyKey: receipt._id, customerName: receipt.customerName });
      await Receipt.updateOne({ _id: receipt._id }, { $set: { invoiceState: 'sent', invoiceSentAt: new Date(now()), invoiceLeaseUntil: null } });
      return true;
    } catch (_) {
      await Receipt.updateOne({ _id: receipt._id, invoiceState: { $ne: 'sent' } }, { $set: { invoiceState: 'pending', invoiceLeaseUntil: null, invoiceNextAttemptAt: new Date(now() + Math.min(3600000, 60000 * 2 ** Math.min(receipt.invoiceAttempts, 6))) } });
      return false;
    }
  }
  async function deliverOneWhatsApp() {
    if (!sendWhatsAppConfirmation || !approvedWhatsAppTemplate) return false;
    await ready();
    const current = new Date(now());
    const receipt = await Receipt.findOneAndUpdate({ whatsAppState: { $in: ['pending', 'processing'] }, $or: [{ whatsAppLeaseUntil: null }, { whatsAppLeaseUntil: { $lte: current } }] },
      { $set: { whatsAppState: 'processing', whatsAppLeaseUntil: new Date(now() + 300000) } }, { returnDocument: 'after' }).lean();
    if (!receipt) return false;
    try {
      const user = await User.findById(receipt.userId).lean();
      if (user?.membershipWhatsAppConsent !== true) {
        await Receipt.updateOne({ _id: receipt._id }, { $set: { whatsAppState: 'not_requested', whatsAppLeaseUntil: null } }); return false;
      }
      await sendWhatsAppConfirmation({ user, receipt, template: approvedWhatsAppTemplate, idempotencyKey: receipt._id });
      await Receipt.updateOne({ _id: receipt._id }, { $set: { whatsAppState: 'sent', whatsAppLeaseUntil: null } }); return true;
    } catch (_) {
      await Receipt.updateOne({ _id: receipt._id }, { $set: { whatsAppState: 'pending', whatsAppLeaseUntil: new Date(now() + 300000) } }); return false;
    }
  }
  return { profileCompleted, grantRegistrationTrial, rememberOrder, verifyAndActivate, activateCaptured, reconcileOrder, enqueueWebhook, processOneWebhook, assertMaterialAccess, deliverOneInvoice, deliverOneWhatsApp, models: { Order, Receipt, WebhookJob } };
};
module.exports.liveTrial = liveTrial;
module.exports.livePaid = livePaid;
