const crypto = require('node:crypto');
const fail = (status, message) => Object.assign(new Error(message), { status });
const id = value => String(value?._id || value || '');
const DAY = 86400000;

module.exports = ({ mongoose, User, service, razorpay, razorpaySecret, now = Date.now }) => {
  const { Order, Receipt } = service.models;
  async function reserveTrial(userId) {
    const user = await User.findById(userId).lean();
    if (!user?.isVerified) throw fail(403, 'Verify your account before authorising Autopay.');
    if (user.autopayTrialUsedAt || user.autopaySetupLocked || user.autopaySubscriptionId) throw fail(409, 'An Autopay trial has already been used or its setup is pending. Check the existing subscription.');
    if (user.activePlan && (!user.planExpiryDate || +new Date(user.planExpiryDate) > now())) throw fail(409, 'Your paid membership is already active.');
    const oldTrial = user.trial?.granted === true;
    const endsAt = oldTrial ? +new Date(user.trial.endsAt) : now() + 15 * DAY;
    if (!Number.isFinite(endsAt) || endsAt <= now() || (oldTrial && user.trial.status !== 'active')) throw fail(409, 'Your free trial has ended. Choose Buy Now.');
    const locked = await User.updateOne({ _id: userId, autopayTrialUsedAt: null, autopaySetupLocked: { $ne: true }, autopaySubscriptionId: null }, { $set: { autopaySetupLocked: true } });
    if (!locked.modifiedCount) throw fail(409, 'Another Autopay setup is already pending.');
    return Math.floor(endsAt / 1000);
  }

  async function remember({ subscription, userId, planId, selectedCategories, selectedAddons = [], subtotal, discountAmount, couponCode }) {
    if (!/^sub_[A-Za-z0-9]+$/.test(subscription?.id || '') || !subscription.plan_id || !Number.isSafeInteger(subscription.start_at)) throw fail(503, 'The subscription could not be confirmed.');
    // Save a known provider reference even if a later metadata check needs retry.
    await User.updateOne({ _id: userId }, { $set: { autopaySubscriptionId: subscription.id } });
    const providerPlan = await razorpay.plans.fetch(subscription.plan_id);
    const item = providerPlan?.item;
    const startsAt = new Date(subscription.start_at * 1000);
    const expectedAmount = Math.round((subtotal - discountAmount) * 1.18) * 100;
    if (+startsAt <= now() || +startsAt > now() + 15 * DAY + 60000 || !Number.isSafeInteger(item?.amount) || item.amount <= 0 || item.amount !== expectedAmount || item.currency !== 'INR') throw fail(503, 'Invalid trial billing schedule or amount.');
    return service.rememberOrder({ order: { id: subscription.id, amount: item.amount, currency: item.currency || 'INR' }, mode: 'trial', providerPlanId: subscription.plan_id, startsAt,
      userId, planId, selectedCategories, selectedAddons, subtotal, discountAmount, couponCode });
  }

  async function owned(userId, reference) {
    if (!/^sub_[A-Za-z0-9]+$/.test(reference || '')) throw fail(400, 'Invalid subscription reference.');
    const order = await Order.findById(reference).lean();
    if (!order || order.mode !== 'trial' || id(order.userId) !== id(userId)) throw fail(403, 'This subscription does not belong to your account.');
    return order;
  }

  async function applyTrial(order, subscription) {
    const end = +new Date(order.startsAt);
    if (subscription.status !== 'authenticated' || end <= now() || subscription.start_at * 1000 !== end) return false;
    let applied = false;
    await mongoose.connection.transaction(async session => {
      const current = await Order.findById(order._id).session(session);
      if (current.trialAppliedAt) { applied = true; return; }
      const user = await User.findById(order.userId).session(session);
      if (!user || (user.autopayTrialUsedAt && user.autopaySubscriptionId !== order._id)) throw fail(409, 'This trial has already been used.');
      // A late trial callback must never replace a newer paid/admin assignment.
      if (user.activePlan && +new Date(user.planExpiryDate || '2099-01-01') > now()) {
        if (id(user.activePlan) !== id(order.planId) || +new Date(user.planExpiryDate) > end) return;
      }
      user.activePlan = order.planId; user.planExpiryDate = new Date(end); user.subscriptionType = `Trial - ${order.planName}`;
      user.unlockedCategories = order.selectedCategories; user.purchasedAddons = order.selectedAddons;
      user.hasLeaderAccess = order.isLeaderIncluded; user.razorpaySubscriptionId = order._id; user.subscriptionStatus = 'authenticated';
      user.autopaySubscriptionId = order._id; user.autopayTrialUsedAt ||= new Date(now());
      await user.save({ session });
      current.trialAppliedAt = new Date(now()); await current.save({ session });
      applied = true;
    });
    return applied;
  }

  async function reconcile(userId, reference) {
    const order = await owned(userId, reference);
    if (!razorpay?.subscriptions?.fetch) throw fail(503, 'Subscription status is temporarily unavailable.');
    const subscription = await razorpay.subscriptions.fetch(reference);
    if (subscription.id !== reference || subscription.plan_id !== order.providerPlanId) throw fail(400, 'Subscription details do not match.');
    if (await applyTrial(order, subscription)) return { state: 'trial_active', verified: true, reference, planId: id(order.planId) };
    // Only a captured recurring payment grants paid access. An active mandate
    // alone, or its INR 1 authorisation, is not a purchased billing period.
    if (['active', 'pending', 'halted', 'cancelled', 'completed', 'paused'].includes(subscription.status)) {
      const invoices = await razorpay.invoices.all({ subscription_id: reference, count: 100 });
      if (!Array.isArray(invoices?.items)) throw fail(503, 'Subscription billing status is incomplete.');
      for (const invoice of invoices.items.filter(x => x.subscription_id === reference && x.status === 'paid' && x.payment_id).sort((a, b) => (b.paid_at || 0) - (a.paid_at || 0))) {
        const payment = await razorpay.payments.fetch(invoice.payment_id);
        if (payment.invoice_id !== invoice.id || payment.status !== 'captured' || payment.amount !== order.amount || payment.currency !== order.currency || payment.refunded || payment.amount_refunded) continue;
        const inCurrentPeriod = Number.isFinite(subscription.current_start) && invoice.paid_at >= subscription.current_start && invoice.paid_at <= subscription.current_end;
        const periodEnd = invoice.billing_end || (inCurrentPeriod ? subscription.current_end : 0);
        const expiresAt = periodEnd * 1000;
        if (!Number.isFinite(expiresAt) || expiresAt <= now()) continue;
        await service.activateCaptured(userId, order, payment, { subscriptionId: reference, expiresAt });
        return { state: 'subscription_active', verified: true, reference, planId: id(order.planId), paymentId: payment.id };
      }
    }
    // Preserve an already purchased period when Autopay is cancelled, but do
    // not extend a trial or paid expiry from a mandate status change.
    await User.updateOne({ _id: userId, autopaySubscriptionId: reference }, { $set: { subscriptionStatus: subscription.status } });
    return { state: subscription.status || 'pending', verified: false, reference, planId: id(order.planId) };
  }

  async function verify(userId, body = {}) {
    const order = await owned(userId, body.razorpay_subscription_id);
    if (!razorpaySecret || !/^pay_[A-Za-z0-9]+$/.test(body.razorpay_payment_id || '') || !/^[0-9a-f]{64}$/i.test(body.razorpay_signature || '')) throw fail(400, 'Subscription confirmation is incomplete.');
    const expected = crypto.createHmac('sha256', razorpaySecret).update(`${body.razorpay_payment_id}|${order._id}`).digest();
    if (!crypto.timingSafeEqual(expected, Buffer.from(body.razorpay_signature, 'hex'))) throw fail(400, 'Subscription signature could not be verified.');
    const result = await reconcile(userId, order._id);
    if (!result.verified) throw fail(409, 'Subscription authorisation is pending. Check status before authorising again.');
    return { success: true, data: result };
  }

  async function handleEvent(reference) {
    const order = await Order.findById(reference).lean();
    if (order?.mode === 'trial') await reconcile(order.userId, reference);
  }
  async function releaseRejectedTrial(userId, error) {
    if (Number(error?.statusCode) >= 400 && Number(error.statusCode) < 500) {
      await User.updateOne({ _id: userId, autopaySubscriptionId: null, autopayTrialUsedAt: null }, { $set: { autopaySetupLocked: false } });
    }
  }
  async function accountSubscription(userId) {
    const user = await User.findById(userId).lean();
    if (!user) throw fail(401, 'Please sign in again.');
    const reference = user.autopaySubscriptionId || user.razorpaySubscriptionId;
    if (!reference) return null;
    const subscription = await razorpay.subscriptions.fetch(reference);
    if (subscription.id !== reference || (subscription.notes?.userId && id(subscription.notes.userId) !== id(userId))) throw fail(403, 'Subscription ownership could not be confirmed.');
    return subscription;
  }
  async function assertCanBuyOnce(userId) {
    const subscription = await accountSubscription(userId);
    if (subscription && !['cancelled', 'completed', 'expired'].includes(subscription.status)) throw fail(409, 'Autopay is already set up for your account. Cancel future Autopay charges before making a separate Buy Now purchase.');
  }
  async function cancel(userId) {
    const subscription = await accountSubscription(userId);
    if (!subscription) return { success: true, state: 'not_configured' };
    const stopped = ['cancelled', 'completed', 'expired'].includes(subscription.status) ? subscription : await razorpay.subscriptions.cancel(subscription.id, false);
    if (!['cancelled', 'completed', 'expired'].includes(stopped.status)) throw fail(409, 'Autopay cancellation is not confirmed yet. Check status before buying again.');
    await User.updateOne({ _id: userId }, { $set: { subscriptionStatus: stopped.status } });
    await User.updateOne({ _id: userId, autopayTrialUsedAt: null }, { $set: { autopaySetupLocked: false, autopaySubscriptionId: null } });
    return { success: true, state: stopped.status };
  }
  return { reserveTrial, remember, reconcile, verify, handleEvent, releaseRejectedTrial, assertCanBuyOnce, cancel };
};
