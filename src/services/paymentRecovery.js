import Storage from './storage';

export const paymentOwner = user => String(user?._id || user?.id || user?.userId || user?.mobile || user?.email || '').trim().toLowerCase();
const keyFor = user => `@policybhandar_payment_pending_v1:${encodeURIComponent(paymentOwner(user))}`;
const historyKeyFor = user => `@policybhandar_payment_history_v1:${encodeURIComponent(paymentOwner(user))}`;
const reference = checkout => checkout?.data?.id || checkout?.data?.order_id || checkout?.data?.subscription_id || '';
const mutations = new Map();
const mutate = (user, operation) => {
  const key = keyFor(user);
  const task = (mutations.get(key) || Promise.resolve()).catch(() => {}).then(operation);
  mutations.set(key, task);
  task.finally(() => { if (mutations.get(key) === task) mutations.delete(key); }).catch(() => {});
  return task;
};

export const readPendingPayment = async user => {
  if (!paymentOwner(user)) return null;
  try {
    const saved = JSON.parse(await Storage.getItem(keyFor(user)) || 'null');
    return saved?.owner === paymentOwner(user) && /^(order_|sub_)/.test(reference(saved.checkout)) ? saved : null;
  } catch (_) { return null; }
};

const readHistory = async user => {
  if (!paymentOwner(user)) return [];
  const values = JSON.parse(await Storage.getItem(historyKeyFor(user)) || '[]');
  return Array.isArray(values) ? values.filter(value => value?.owner === paymentOwner(user) && /^(order_|sub_)/.test(reference(value.checkout))) : [];
};

export const readSavedPayments = async user => {
  const [pending, history] = await Promise.all([readPendingPayment(user), readHistory(user)]);
  const records = pending ? [pending, ...history] : history;
  return records.filter((value, index) => records.findIndex(other => reference(other.checkout) === reference(value.checkout)) === index);
};

// Keep user-confirmed unpaid references recoverable without blocking plan selection.
export const deferUnpaidCheckout = (user, checkout) => mutate(user, async () => {
  const pending = await readPendingPayment(user);
  if (!pending || reference(pending.checkout) !== reference(checkout)) return;
  if (pending.receipt || pending.verified) throw new Error('This payment needs confirmation. Please check its status before starting another checkout.');
  const history = await readHistory(user);
  await Storage.setItemDurable(historyKeyFor(user), JSON.stringify([
    { ...pending, deferredAt: Date.now() }, ...history.filter(value => reference(value.checkout) !== reference(checkout)),
  ]));
  // Do not release the active reference until its history write has succeeded.
  await Storage.setItemDurable(keyFor(user), 'null');
});

export const savePendingPayment = (user, checkout, receipt = null, verified = false) => mutate(user, async () => {
  if (!paymentOwner(user) || !reference(checkout)) return;
  const existing = await readPendingPayment(user);
  const history = await readHistory(user);
  const historical = history.find(value => reference(value.checkout) === reference(checkout));
  const activeMatches = existing && reference(existing.checkout) === reference(checkout);
  if (existing && !activeMatches && !historical) throw new Error('Another payment is still pending. Check its status before starting a new purchase.');
  const previous = activeMatches ? existing : historical;
  const { mode, key, data, planId, planName, selectedCategories, selectedAddons, couponCode, previousPlanId, previousValidTill } = checkout;
  // Keep only verification context; do not save customer prefill or authentication tokens.
  const pending = { owner: paymentOwner(user), savedAt: Date.now(), verified: verified || previous?.verified === true,
    checkout: { mode, key, data: { id: reference(checkout), amount: data?.amount, currency: data?.currency }, planId, planName, selectedCategories, selectedAddons, couponCode, previousPlanId, previousValidTill },
    receipt: receipt ? { razorpay_payment_id: receipt.razorpay_payment_id, razorpay_order_id: receipt.razorpay_order_id,
      razorpay_subscription_id: receipt.razorpay_subscription_id, razorpay_signature: receipt.razorpay_signature } : previous?.receipt || null,
  };
  if (historical && !activeMatches) {
    await Storage.setItemDurable(historyKeyFor(user), JSON.stringify(history.map(value => reference(value.checkout) === reference(checkout) ? { ...pending, deferredAt: historical.deferredAt } : value)));
    return;
  }
  await Storage.setItemDurable(keyFor(user), JSON.stringify(pending));
});

export const clearPendingPayment = (user, checkout) => mutate(user, async () => {
  const history = await readHistory(user);
  const remaining = history.filter(value => reference(value.checkout) !== reference(checkout));
  if (remaining.length !== history.length) await Storage.setItemDurable(historyKeyFor(user), JSON.stringify(remaining));
  const saved = await readPendingPayment(user);
  if (saved && reference(saved.checkout) === reference(checkout)) await Storage.removeItem(keyFor(user));
});
