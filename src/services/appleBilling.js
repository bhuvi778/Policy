import Storage from './storage';
import { getSubscriptionInfo } from '../utils/subscriptionInfo';
import { membershipMatchesCheckout } from './paymentCheckout';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const owner = user => String(user?._id || user?.id || user?.userId || '').trim();
const transactionId = purchase => String(purchase?.id || purchase?.transactionId || '');
export const applePeriodLabel = product => {
  const count = Number(product?.subscriptionPeriodNumberIOS);
  const unit = product?.subscriptionPeriodUnitIOS;
  return count > 0 && ['day', 'week', 'month', 'year'].includes(unit) ? `${count} ${unit}${count === 1 ? '' : 's'}` : '';
};
export const appleProductsForDisplay = (catalog, products) => catalog.products.filter(p => p.availableForSale !== false).map(plan => {
  const product = products.find(item => item.id === plan.productId && item.platform === 'ios' && item.type === 'subs');
  return product && product.displayPrice && applePeriodLabel(product) && product.subscriptionGroupIdIOS === catalog.subscriptionGroupId
    ? { ...plan, product, priceLabel: product.displayPrice, periodLabel: applePeriodLabel(product) } : null;
}).filter(Boolean);

// The StoreKit queue retains unfinished transactions. Only IDs (never JWS,
// authentication tokens or customer prefill) are persisted in this app.
export const createAppleBilling = ({ native, api, user, token, refreshProfile, handleUnauthorized, isCurrent = () => true, onState = () => {}, storage = Storage }) => {
  if (!owner(user) || !token) throw new Error('Please log in to manage your membership.');
  const key = `@policybhandar_apple_pending_v1:${encodeURIComponent(owner(user))}`;
  const processing = new Map();
  const unsettled = new Set();
  let catalog = null, plans = [], closed = false, requesting = false;
  let successListener, errorListener;
  const current = () => !closed && isCurrent();
  const emit = value => { if (current()) onState(value); };
  const availablePurchases = async () => {
    const [unfinished, active] = await Promise.all([
      native.getPendingTransactionsIOS(),
      native.getAvailablePurchases({ onlyIncludeActiveItemsIOS: true, alsoPublishToEventListenerIOS: false }),
    ]);
    return [...new Map([...(unfinished || []), ...(active || [])].map(p => [transactionId(p), p])).values()];
  };
  const pending = async (purchase, remove = false) => {
    try {
      const saved = JSON.parse(await storage.getItem(key) || '[]');
      const entries = saved.filter(item => item.id !== transactionId(purchase));
      if (!remove) entries.push({ id: transactionId(purchase), productId: purchase.productId });
      await storage.setItemDurable(key, JSON.stringify(entries));
    } catch (_) { /* StoreKit itself keeps the unfinished transaction. */ }
  };
  const reportError = async error => {
    requesting = false;
    if (!current()) return;
    if (await handleUnauthorized?.(error)) return;
    const code = String(error?.code || '');
    emit({ busy: false, phase: ['pending', 'deferred-payment'].includes(code) ? 'awaiting-apple' : code === 'user-cancelled' ? 'cancelled' : 'error',
      message: ['pending', 'deferred-payment'].includes(code) ? 'Waiting for Apple approval. Your access will update after confirmation.'
        : code === 'user-cancelled' ? 'Purchase cancelled. No membership was activated.'
          : error?.data?.error || error?.message || 'Membership could not be confirmed. Use Restore Purchases before paying again.' });
  };
  const processPurchase = purchase => {
    const id = transactionId(purchase);
    if (processing.has(id)) return processing.get(id);
    const work = (async () => {
      if (!current()) return null;
      if (purchase?.purchaseState === 'pending') {
        requesting = false;
        emit({ busy: false, phase: 'awaiting-apple', message: 'Waiting for Apple approval. You can return later to restore your purchase.' });
        return null;
      }
      if (purchase?.store !== 'apple' || purchase?.purchaseState !== 'purchased' || !id || !catalog?.products.some(item => item.productId === purchase.productId)) {
        throw new Error('This purchase does not match an available PolicyBhandar membership.');
      }
      if (!purchase.purchaseToken || (purchase.appAccountToken && String(purchase.appAccountToken).toLowerCase() !== catalog.appAccountToken.toLowerCase())) {
        throw new Error('This purchase belongs to another PolicyBhandar account or could not be verified. Sign in to the account used to purchase it.');
      }
      unsettled.add(id);
      await pending(purchase);
      if (!current()) return null;
      emit({ busy: true, phase: 'verifying', message: 'Confirming your purchase…' });
      const result = await api.verifyApplePurchase({ signedTransactionInfo: purchase.purchaseToken }, { token });
      if (!current()) return null;
      const receipt = result?.data;
      if (receipt?.success !== true || receipt?.processed !== true) throw new Error('Confirmation is pending. Restore Purchases before paying again.');
      // The server has durably processed and bound this transaction to its owner.
      // A native callback or decoded JWT on its own never unlocks backend access.
      await native.finishTransaction({ purchase, isConsumable: false });
      await pending(purchase, true);
      unsettled.delete(id);
      if (!current()) return null;
      const profile = await refreshProfile({ force: true, membershipOnly: true });
      if (!current()) return null;
      const active = receipt.active === true && getSubscriptionInfo(profile).active && membershipMatchesCheckout(profile, { planId: receipt.planId });
      requesting = false;
      emit({ busy: false, phase: active ? 'active' : receipt.active ? 'pending-activation' : 'checked',
        message: active ? 'Your membership is active.' : receipt.active ? 'Purchase confirmed. Refresh your membership status shortly.' : 'Purchase checked. Your current membership status is shown above.' });
      return { processed: true, active };
    })().catch(async error => { await reportError(error); return null; }).finally(() => processing.delete(id));
    processing.set(id, work);
    return work;
  };
  return {
    async start() {
      emit({ plans: [], canRestore: false, busy: true, phase: 'loading', message: 'Loading membership plans…' });
      try {
        try { for (const entry of JSON.parse(await storage.getItem(key) || '[]')) if (entry.id) unsettled.add(entry.id); } catch (_) {}
        const response = await api.getAppleBillingCatalog({ token });
        if (!current()) return [];
        catalog = response?.data?.data;
        if (!uuid.test(catalog?.appAccountToken || '') || !catalog?.subscriptionGroupId || !Array.isArray(catalog?.products) || !catalog.products.length || catalog.products.some(p => !p.productId || !p.planId)) {
          throw new Error('Membership plans are temporarily unavailable. Please try again later.');
        }
        successListener = native.purchaseUpdatedListener(p => { processPurchase(p); });
        errorListener = native.purchaseErrorListener(e => { reportError(e); });
        if (!await native.initConnection()) throw new Error('The App Store is unavailable. Please try again.');
        if (!current()) return [];
        emit({ canRestore: true });
        const forSale = catalog.products.filter(p => p.availableForSale !== false);
        const products = forSale.length ? await native.fetchProducts({ skus: forSale.map(p => p.productId), type: 'subs' }) : [];
        plans = appleProductsForDisplay(catalog, products || []);
        if (plans.length !== forSale.length) throw new Error('Some membership details could not be loaded from the App Store. Please retry.');
        emit({ plans, canRestore: true, busy: false, phase: 'ready', message: plans.length ? '' : 'No new plans are on sale. You can restore an existing purchase.' });
        // Reconcile interrupted purchases without forcing an Apple sign-in prompt.
        const available = await availablePurchases();
        for (const purchase of available || []) if (current() && catalog.products.some(p => p.productId === purchase.productId)) await processPurchase(purchase);
        return plans;
      } catch (error) { await reportError(error); return []; }
    },
    async buy(productId) {
      if (!current() || requesting) return;
      if (unsettled.size) return reportError(new Error('A previous purchase is awaiting confirmation. Use Restore Purchases before paying again.'));
      if (!plans.some(plan => plan.productId === productId)) return reportError(new Error('Reload the plan details before purchasing.'));
      requesting = true;
      emit({ busy: true, phase: 'purchasing', message: 'Confirm your subscription with Apple.' });
      try {
        const prepared = await api.prepareApplePurchase({ productId }, { token });
        if (!current()) return;
        if (prepared?.data?.data?.appAccountToken !== catalog.appAccountToken) throw new Error('Your account changed. Reload membership plans before purchasing.');
        await native.requestPurchase({ type: 'subs', request: { apple: { sku: productId, appAccountToken: catalog.appAccountToken, andDangerouslyFinishTransactionAutomatically: false } } });
        // Store outcomes arrive through purchaseUpdatedListener/purchaseErrorListener.
      } catch (error) { await reportError(error); }
    },
    async restore() {
      if (!current() || requesting || !catalog) return;
      requesting = true;
      emit({ busy: true, phase: 'restoring', message: 'Restoring your purchases…' });
      try {
        await native.syncIOS();
        if (!current()) return;
        const available = await availablePurchases();
        const supported = (available || []).filter(p => catalog.products.some(c => c.productId === p.productId));
        if (!supported.length) emit({ busy: false, phase: 'nothing-to-restore', message: 'No active purchases were found for this Apple Account.' });
        for (const purchase of supported) { if (!current()) break; await processPurchase(purchase); }
      } catch (error) { await reportError(error); }
      finally { requesting = false; }
    },
    close() { closed = true; successListener?.remove(); errorListener?.remove(); native.endConnection().catch(() => {}); },
  };
};
