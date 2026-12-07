const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('@babel/core');

function loader(overrides = {}) {
  const cache = new Map();
  function load(file) {
    const filename = path.resolve(file);
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} }; cache.set(filename, module);
    const { code } = babel.transformSync(fs.readFileSync(filename, 'utf8'), {
      configFile: false, babelrc: false,
      plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs'],
    });
    const req = id => {
      if (Object.hasOwn(overrides, id)) return overrides[id];
      if (id.startsWith('.')) return load(path.resolve(path.dirname(filename), id + (path.extname(id) ? '' : '.js')));
      return require(id);
    };
    new Function('require', 'module', 'exports', 'setTimeout', 'clearTimeout', code)(req, module, module.exports, overrides.__setTimeout || setTimeout, overrides.__clearTimeout || clearTimeout);
    return module.exports;
  }
  return load;
}
const load = loader();
const checkout = load('src/services/paymentCheckout.js');
const { getSubscriptionInfo } = load('src/utils/subscriptionInfo.js');
const { extractUserData } = load('src/utils/extractUserData.js');

test('Razorpay order takes priority over a generic hosted or store URL', () => {
  const detail = checkout.getCheckoutDetails({ key: 'rzp_test_fixture', data: { order: { id: 'order_fixture', amount: 12300 } }, url: 'https://play.google.com/store/apps' });
  assert.equal(detail.nativeReady, true);
  assert.equal(detail.url, '');
  assert.equal(detail.data.id, 'order_fixture');
  assert.equal(checkout.getCheckoutDetails({ key: 'fixture', data: { id: 'unrelated_database_id' } }).nativeReady, false);
  assert.equal(checkout.getCheckoutDetails({ data: { paymentUrl: 'https://rzp.io/i/fixture' } }).url, 'https://rzp.io/i/fixture');
});

test('trial subscriptions use subscription_id and do not invent a customer phone number', () => {
  const detail = checkout.getCheckoutDetails({ data: { key: 'rzp_test_fixture', subscription_id: 'sub_fixture' } }, 'trial');
  const options = checkout.buildRazorpayOptions({ ...detail, mode: 'trial' });
  assert.equal(options.subscription_id, 'sub_fixture');
  assert.equal(options.order_id, undefined);
  assert.equal(options.prefill.contact, '');
});

test('current backend data/order envelope opens native checkout with the server amount in paise', () => {
  const detail = checkout.getCheckoutDetails({ success: true, data: { id: 'order_backend', amount: 118000, currency: 'INR' }, key: 'rzp_test_fixture' });
  assert.equal(detail.nativeReady, true);
  const options = checkout.buildRazorpayOptions(detail);
  assert.equal(options.order_id, 'order_backend');
  assert.equal(options.amount, 118000);
});

test('only a complete receipt matching the server-created order is submitted for verification', () => {
  const order = { key: 'fixture', planId: 'plan-fixture', data: { id: 'order_fixture' }, selectedCategories: ['motor'] };
  const receipt = { razorpay_order_id: 'order_fixture', razorpay_payment_id: 'pay_fixture', razorpay_signature: 'fixture-signature' };
  assert.equal(checkout.buildPaymentVerification(order, receipt).selectedCategories[0], 'motor');
  assert.throws(() => checkout.buildPaymentVerification(order, { ...receipt, razorpay_order_id: 'order_other' }));
  assert.throws(() => checkout.buildPaymentVerification(order, { ...receipt, razorpay_signature: '' }));
});

test('store redirects are rejected and success URLs are only refresh signals', () => {
  for (const url of ['market://details?id=app', ' https://play.google.com/store/apps/details?id=app ', 'itms-apps://apps.apple.com/app/id1']) {
    assert.equal(checkout.isStoreUrl(url), true);
    assert.equal(checkout.isHttpsPaymentUrl(url), false);
  }
  assert.equal(checkout.paymentReturnState('https://merchant.test/success?status=failed'), 'failed');
  assert.equal(checkout.paymentReturnState('https://merchant.test/page?next=/success'), '');
  assert.equal(checkout.paymentReturnState('https://merchant.test/success'), 'returned');
});

test('membership polling bypasses cache and waits for a fresh active backend profile', async () => {
  const calls = [];
  const profile = await checkout.waitForMembership(async options => {
    calls.push(options);
    return { subscription: { status: calls.length < 3 ? 'pending' : 'active' } };
  }, value => getSubscriptionInfo(value).active, { delayMs: 0 });
  assert.equal(calls.length, 3);
  assert.ok(calls.every(options => options.force && options.membershipOnly));
  assert.equal(getSubscriptionInfo(profile).active, true);
  let count = 0;
  await checkout.waitForMembership(async () => { count++; }, () => true, { isCurrent: () => false });
  assert.equal(count, 0);
});

test('admin subscription envelopes preserve user identity and authoritative membership', () => {
  const user = extractUserData({ success: true, data: { user: { _id: 'fixture-user', name: 'Fixture' }, subscription: { status: 'active', plan: { name: 'Admin Plan' } } } });
  assert.equal(user.name, 'Fixture');
  assert.equal(getSubscriptionInfo(user).name, 'Admin Plan');
  assert.equal(getSubscriptionInfo(user).active, true);
  assert.equal(getSubscriptionInfo({ activePlan: { _id: 'assigned', name: 'Admin Plan' } }).active, true);
  assert.equal(getSubscriptionInfo({ planId: 'selected-but-unpaid' }).active, false);
  assert.equal(getSubscriptionInfo({ isSubscribed: 'false', subscriptionId: 'sub_unpaid' }).active, false);
  assert.equal(getSubscriptionInfo({ planId: 'assigned', paymentStatus: 'paid' }).active, true);
  assert.equal(getSubscriptionInfo({ paymentStatus: 'paid' }).active, false);
});

test('expired and pending subscriptions cannot unlock access through stale flags or dates', () => {
  assert.equal(getSubscriptionInfo({ hasActivePlan: true, subscription: { status: 'expired' } }).active, false);
  assert.equal(getSubscriptionInfo({ activePlan: 'old', expiryDate: '2000-01-01', hasActivePlan: true }).active, false);
  assert.equal(getSubscriptionInfo({ subscription: { id: 'sub_pending', status: 'pending', endDate: '2099-01-01' } }).active, false);
  assert.equal(getSubscriptionInfo({ subscription: {}, activePlan: { id: 'admin', name: 'Admin Plan' } }).active, true);
  assert.equal(getSubscriptionInfo({ subscription: { status: 'active', planId: { name: 'Gold' } } }).name, 'Gold');
});

function authHarness({ initialUser = { name: 'Fixture', hasActivePlan: false }, initialToken = 'fixture-token', profile, syncQueued = async () => null, cleanupWait } = {}) {
  let index = 0;
  const hooks = [];
  const storage = new Map();
  const effects = [];
  let reads = 0;
  const React = {
    createContext: () => ({ Provider: 'Provider' }), createElement: (type, props) => ({ type, props }),
    useState(value) { const key = index++; if (!(key in hooks)) hooks[key] = key === 0 ? initialUser : key === 1 ? initialToken : value; return [hooks[key], next => { hooks[key] = typeof next === 'function' ? next(hooks[key]) : next; }]; },
    useRef(value) { const key = index++; return hooks[key] ||= { current: value }; },
    useEffect(fn) { index++; effects.push(fn); }, useCallback(fn) { index++; return fn; },
  };
  const api = { setAuthToken() {}, getProfile: async options => { reads++; assert.equal(options.token, 'fixture-token'); assert.equal(options.cache, false); return { data: await profile(reads) }; } };
  const context = loader({
    react: React, 'react-native': { AppState: {} }, '../services/api': api,
    '../services/storage': { __esModule: true, default: { getItem: async key => storage.get(key), setItem: async (key, value) => storage.set(key, value), removeItem: async key => storage.delete(key), multiRemove: async keys => { if (cleanupWait) await cleanupWait; keys.forEach(key => storage.delete(key)); } } },
    '../services/profileSupplement': { restoreProfileSupplement: async x => x, persistProfileSupplement: async () => {} },
    '../services/profileSync': { syncQueuedProfile: syncQueued, queueProfileUpdate: async x => x },
  })('src/context/AuthContext.js');
  return { context, storage, mount: () => effects[0](), render() { index = 0; return context.AuthProvider({}).props.value; }, reads: () => reads };
}

test('cached profile without an authentication token cannot restore a signed-in app', async () => {
  const h = authHarness({ initialUser: null, initialToken: null, profile: async () => { throw Error('Profile must not be requested without a token'); } });
  h.storage.set('@policybhandar_user', JSON.stringify({ name: 'Cached member', hasActivePlan: true }));
  h.render(); h.mount(); await settle();
  assert.equal(h.render().user, null); assert.equal(h.render().token, null);
  assert.equal(h.render().authLoading, false); assert.equal(h.reads(), 0);
});

test('rejected saved session returns to login while retaining pending payments and profile edits', async () => {
  const h = authHarness({ profile: async () => { throw Object.assign(Error('Not authorized'), { response: { status: 401 } }); } });
  h.storage.set('@policybhandar_token', 'fixture-token');
  h.storage.set('@policybhandar_payment_pending_v1:fixture', 'payment-fixture');
  h.storage.set('@profile_pending_fixture', 'profile-fixture');
  await h.render().refreshProfile({ force: true, membershipOnly: true });
  const auth = h.render();
  assert.equal(auth.user, null); assert.equal(auth.token, null); assert.equal(auth.sessionExpired, true);
  assert.equal(h.storage.has('@policybhandar_token'), false);
  assert.equal(h.storage.get('@policybhandar_payment_pending_v1:fixture'), 'payment-fixture');
  assert.equal(h.storage.get('@profile_pending_fixture'), 'profile-fixture');
});

test('server failure and timeout preserve the current login instead of expiring it', async () => {
  for (const error of [Object.assign(Error('Server unavailable'), { response: { status: 503 } }), Error('Request timed out')]) {
    const h = authHarness({ profile: async () => { throw error; } });
    await h.render().refreshProfile({ force: true, membershipOnly: true });
    assert.equal(h.render().token, 'fixture-token');
    assert.equal(h.render().sessionExpired, false);
  }
});

test('an old 401 cannot sign out a newer login, even when its token string is unchanged', async () => {
  let reject;
  const old = new Promise((_, fail) => { reject = fail; });
  const h = authHarness({ profile: async count => count === 1 ? old : { name: 'New login' } });
  const auth = h.render();
  const read = auth.refreshProfile({ force: true, membershipOnly: true });
  await auth.loginWithToken('fixture-token', { name: 'New login' });
  reject(Object.assign(Error('Not authorized'), { response: { status: 401 } }));
  await read; await settle();
  assert.equal(await auth.handleUnauthorized({ response: { status: 401 } }), false);
  assert.equal(h.render().user.name, 'New login');
  assert.equal(h.render().sessionExpired, false);
});

test('a fresh login waits for earlier authentication cleanup so its token survives', async () => {
  let release;
  const h = authHarness({ cleanupWait: new Promise(resolve => { release = resolve; }), profile: async () => ({ name: 'New login' }) });
  const auth = h.render();
  const invalidation = auth.handleUnauthorized({ response: { status: 401 } });
  const login = auth.loginWithToken('fixture-token', { name: 'New login' });
  await settle();
  assert.equal(h.render().user, null);
  release(); await invalidation; await login; await settle();
  assert.equal(h.storage.get('@policybhandar_token'), 'fixture-token');
  assert.equal(h.storage.has('@policybhandar_force_logged_out'), false);
  assert.equal(h.render().sessionExpired, false);
});

test('pending profile edits no longer prevent admin membership reads', async () => {
  const h = authHarness({ profile: async () => ({ name: 'Fixture', activePlan: { id: 'admin', name: 'Assigned Plan' } }), syncQueued: async user => ({ user, synced: false }) });
  const fresh = await h.render().refreshProfile({ force: true });
  assert.equal(h.reads(), 1);
  assert.equal(getSubscriptionInfo(fresh).active, true);
  assert.equal(fresh.hasActivePlan, undefined);
});

test('forced refresh waits for an older read then requests a new post-payment profile', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const h = authHarness({ profile: async count => count === 1 ? pending : { name: 'Fixture', subscription: { status: 'active' } } });
  const auth = h.render();
  const old = auth.refreshProfile({ membershipOnly: true });
  const afterPayment = auth.refreshProfile({ force: true, membershipOnly: true });
  release({ name: 'Fixture', subscription: { status: 'pending' } });
  await old;
  assert.equal(getSubscriptionInfo(await afterPayment).active, true);
  assert.equal(h.reads(), 2);
});

test('a late login profile cannot overwrite a newer confirmed admin activation', async () => {
  let release;
  const oldProfile = new Promise(resolve => { release = resolve; });
  const h = authHarness({ profile: async count => count === 1 ? oldProfile : { name: 'Fixture', subscription: { status: 'active' } } });
  const auth = h.render();
  await auth.loginWithToken('fixture-token', { name: 'Fixture' });
  await settle();
  const fresh = await auth.refreshProfile({ force: true, membershipOnly: true });
  assert.equal(getSubscriptionInfo(fresh).active, true);
  release({ name: 'Fixture', subscription: { status: 'pending' } });
  await settle();
  assert.equal(getSubscriptionInfo(h.render().user).active, true);
});

test('fresh revoked membership removes stale active-plan fields while keeping pending personal edits', () => {
  const h = authHarness();
  const merged = h.context.mergeUserData({ name: 'Fixture', activePlan: 'old', hasActivePlan: true, _pendingProfilePatch: { name: 'Local edit' } }, { subscription: { status: 'inactive' } });
  assert.equal(merged.name, 'Local edit');
  assert.equal(merged.activePlan, undefined);
  assert.equal(getSubscriptionInfo(merged).active, false);
});

function paymentHarness({ response, sdkError, sdkPromise, verificationError, active = true, hosted = false, pendingPayment, profile, mode = 'direct', storageError = false, onUnauthorized, fromRegistration = true, refreshProfile: readProfile, onClearPending, verifyPayment, expectedMembership, reconcile, previousPlanId, previousValidTill } = {}) {
  let index = 0;
  const hooks = [], effects = [], alerts = [], verifiedBodies = [], resets = [], openedUrls = [], refreshes = [], appStateListeners = [], sdkOptions = [];
  let opened = 0;
  const saved = [], reconciliations = [], timers = new Map(); let timerId = 0;
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState(value) { const key = index++; if (!(key in hooks)) hooks[key] = value; return [hooks[key], value => { hooks[key] = value; }]; },
    useRef(value) { const key = index++; return hooks[key] ||= { current: value }; },
    useEffect(fn) { index++; effects.push(fn); }, useCallback(fn) { index++; return fn; },
  };
  const verify = async body => { verifiedBodies.push(body); if (verificationError) throw verificationError; if (verifyPayment) await verifyPayment(body); return { data: { success: true } }; };
  const api = { verifyPaymentOrder: verify, verifyPaymentSubscription: verify, reconcilePayment: async value => { reconciliations.push(value); return reconcile ? reconcile(value) : {data:{success:true,data:{state:'pending'}}}; } };
  const service = { ...checkout, waitForMembership: (refresh, isActive, options) => checkout.waitForMembership(refresh, isActive, { ...options, attempts: 1, delayMs: 0 }) };
  const screen = loader({
    __setTimeout: (fn, ms) => { const id=++timerId;timers.set(id,{fn,ms});return id; }, __clearTimeout: id => timers.delete(id),
    react: React,
    'react-native': { View: 'View', Text: 'Text', TouchableOpacity: 'Button', StatusBar: 'StatusBar', ActivityIndicator: 'Spinner', StyleSheet: { create: x => x }, Alert: { alert: (...args) => alerts.push(args) }, AppState: { addEventListener: (_, fn) => { appStateListeners.push(fn); return { remove() { const i=appStateListeners.indexOf(fn); if(i>=0)appStateListeners.splice(i,1); } }; } }, Linking: { canOpenURL: async () => false, openURL: async url => openedUrls.push(url) } },
    'react-native-webview': { WebView: 'WebView' }, 'react-native-vector-icons/MaterialIcons': () => null,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0 }) },
    '../theme/colors': { Colors: {} }, '../context/AuthContext': { useAuth: () => ({ user: { _id: 'fixture-user' }, token: 'fixture-token', handleUnauthorized: onUnauthorized, refreshProfile: async options => { refreshes.push(options); return readProfile ? readProfile(options) : profile || { activePlan: active ? { _id: 'plan_fixture' } : null, planExpiryDate: active ? '2099-01-01' : null }; } }) },
    '../services/paymentRecovery': { savePendingPayment: async (...value) => { saved.push(value); if (storageError) throw Error('Storage full'); }, clearPendingPayment: async () => onClearPending?.() },
    '../services/appData': { getSubscriptionInfo }, '../services/api': api, '../services/paymentCheckout': service,
    'react-native-razorpay': { __esModule: true, default: { open: async options => { opened++; sdkOptions.push(options); if (sdkError) throw sdkError; return sdkPromise || response; } } },
  })('src/screens/PaymentWebViewScreen.js').default;
  const props = { navigation: { reset: value => resets.push(value) }, route: { params: hosted ? { url: 'https://rzp.io/i/fixture', expectedMembership } : { fromRegistration, pendingPayment, checkout: { mode, key: 'rzp_test_fixture', data: { id: mode === 'trial' ? 'sub_fixture' : 'order_fixture' }, selectedCategories: ['motor'], planId: 'plan_fixture', previousPlanId, previousValidTill } } } };
  function render() {
    index = 0;
    let tree = screen(props);
    while (tree && typeof tree.type === 'function') tree = tree.type(tree.props);
    return tree;
  }
  const tree = render();
  function find(node, type) { if (!node || typeof node !== 'object') return; if (node.type === type) return node; for (const child of (node.props?.children || []).flat(Infinity)) { const found = find(child, type); if (found) return found; } }
  const buttons = (node, result = []) => { if (!node || typeof node !== 'object') return result; if (node.type === 'Button') result.push(node); (node.props?.children || []).flat(Infinity).forEach(child => buttons(child, result)); return result; };
  return { tree, render, effects, alerts, verifiedBodies, resets, openedUrls, refreshes, sdkOptions, saved, reconciliations, timers, appState: state => appStateListeners.slice().forEach(fn=>fn(state)), buttons: () => buttons(render()), opened: () => opened, web: () => find(tree, 'WebView') };
}
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };

test('native SDK success verifies on backend, refreshes membership, and returns registration to onboarding', async () => {
  const h = paymentHarness({ response: { razorpay_order_id: 'order_fixture', razorpay_payment_id: 'pay_fixture', razorpay_signature: 'fixture-signature' } });
  h.effects.forEach(effect => effect());
  await settle();
  assert.equal(h.opened(), 1);
  assert.equal(h.verifiedBodies.length, 1);
  assert.deepEqual(h.verifiedBodies[0].selectedCategories, ['motor']);
  assert.ok(h.refreshes[0].force && h.refreshes[0].membershipOnly);
  assert.equal(h.alerts[0][0], 'Payment successful');
  assert.equal(h.sdkOptions[0].redirect, undefined);
  assert.equal(h.sdkOptions[0].callback_url, undefined);
  assert.equal(h.resets[0].routes[0].name, 'Onboarding');
  assert.equal(h.alerts[0][2][0].onPress, undefined);
});

test('existing customer returns to Home automatically after the SDK result and server verification', async () => {
  let resolve, paid=false;
  const response = new Promise(r=>{resolve=r;});
  const h=paymentHarness({fromRegistration:false,response,refreshProfile:async()=>({activePlan:paid?{_id:'plan_fixture'}:null,planExpiryDate:paid?'2099-01-01':null})});h.effects.forEach(effect=>effect());await settle();
  h.appState('background');h.appState('active');await settle();assert.equal(h.verifiedBodies.length,0);assert.equal(h.resets.length,0);
  paid=true;
  resolve({razorpay_order_id:'order_fixture',razorpay_payment_id:'pay_fixture',razorpay_signature:'fixture-signature'});await settle();
  assert.equal(h.resets.length,1);assert.equal(h.resets[0].routes[0].name,'Home');assert.equal(h.alerts.at(-1)[0],'Payment successful');
  h.appState('active');await settle();assert.equal(h.verifiedBodies.length,1);assert.equal(h.resets.length,1);assert.equal(h.openedUrls.length,0);
});

test('foregrounding a verified payment awaiting activation rechecks membership without a second charge', async () => {
  let activated=false;
  const h=paymentHarness({fromRegistration:false,response:{razorpay_order_id:'order_fixture',razorpay_payment_id:'pay_fixture',razorpay_signature:'fixture-signature'},refreshProfile:async()=>({activePlan:activated?{_id:'plan_fixture'}:null,planExpiryDate:activated?'2099-01-01':null})});
  h.effects.forEach(effect=>effect());await settle();assert.equal(h.resets.length,0);activated=true;h.appState('background');h.appState('active');await settle();
  assert.equal(h.resets[0].routes[0].name,'Home');assert.equal(h.verifiedBodies.length,1);assert.equal(h.opened(),1);
});

test('automatic navigation waits for the backend to acknowledge payment verification', async () => {
  let confirm;const pending=new Promise(r=>{confirm=r;});
  const h=paymentHarness({fromRegistration:false,response:{razorpay_order_id:'order_fixture',razorpay_payment_id:'pay_fixture',razorpay_signature:'fixture-signature'},verifyPayment:()=>pending});
  h.effects.forEach(effect=>effect());await settle();assert.equal(h.verifiedBodies.length,1);assert.equal(h.refreshes.length,0);assert.equal(h.resets.length,0);
  confirm();await settle();assert.equal(h.resets[0].routes[0].name,'Home');
});

test('unmount while clearing a recovered receipt cannot navigate or show success over another screen', async () => {
  let release;const clearing=new Promise(r=>{release=r;});
  const h=paymentHarness({response:{razorpay_order_id:'order_fixture',razorpay_payment_id:'pay_fixture',razorpay_signature:'fixture-signature'},onClearPending:()=>clearing});
  const cleanups=h.effects.map(effect=>effect());await settle();cleanups.forEach(cleanup=>cleanup?.());release();await settle();
  assert.equal(h.resets.length,0);assert.equal(h.alerts.length,0);
});

test('a verified payment awaiting activation never shows a false active-plan success', async () => {
  const h = paymentHarness({ active: false, response: { razorpay_order_id: 'order_fixture', razorpay_payment_id: 'pay_fixture', razorpay_signature: 'fixture-signature' } });
  h.effects.forEach(effect => effect());
  await settle();
  assert.equal(h.verifiedBodies.length, 1);
  assert.equal(h.resets.length, 0);
  assert.equal(h.alerts.some(alert => alert[0] === 'Membership active'), false);
  assert.match(JSON.stringify(h.render()), /Payment verified.*Do not pay again/);
});

test('checkout cancellation checks server state without inventing a receipt or activating an unpaid plan', async () => {
  const h = paymentHarness({ active:false,sdkError: { code: 0, description: 'Cancelled' } });
  h.effects.forEach(effect => effect());
  await settle();
  assert.equal(h.verifiedBodies.length, 0);
  assert.equal(h.refreshes.length, 1);
  assert.equal(h.resets.length, 0);
});

test('payment verification rejected by authentication requests login instead of showing a generic payment error', async () => {
  let expired = 0;
  const h = paymentHarness({ verificationError: { response: { status: 401 } }, onUnauthorized: async error => { assert.equal(error.response.status, 401); expired++; return true; }, response: { razorpay_order_id: 'order_fixture', razorpay_payment_id: 'pay_fixture', razorpay_signature: 'fixture' } });
  h.effects.forEach(effect => effect()); await settle();
  assert.equal(expired, 1);
  assert.equal(h.verifiedBodies.length, 1);
  assert.equal(h.alerts.length, 0);
  assert.equal(h.resets.length, 0);
});

test('status check recovers a committed activation without repeating a timed-out verification POST', async () => {
  const h = paymentHarness({ verificationError: Error('request timeout'), response: { razorpay_order_id: 'order_fixture', razorpay_payment_id: 'pay_fixture', razorpay_signature: 'fixture-signature' } });
  h.effects.forEach(effect => effect());
  await settle();
  assert.equal(h.alerts[0][0], 'Membership active');
  assert.equal(h.refreshes.length, 1);
  assert.equal(h.alerts.at(-1)[0], 'Membership active');
  assert.equal(h.verifiedBodies.length, 1);
  assert.equal(h.opened(), 1);
});

test('SDK generic error automatically checks server access and never shows it as a failed debit', async () => {
  const h=paymentHarness({fromRegistration:false,sdkError:{code:2,description:'Something went wrong'}});
  h.effects.forEach(effect=>effect());await settle();
  assert.equal(h.opened(),1);assert.equal(h.reconciliations.length,1);assert.equal(h.verifiedBodies.length,0);
  assert.equal(h.resets[0].routes[0].name,'Home');assert.equal(h.alerts.some(x=>/Something went wrong|not completed/.test(JSON.stringify(x))),false);
});
test('missing SDK callback recovers on foreground without reopening or charging again', async () => {
  const h=paymentHarness({fromRegistration:false,sdkPromise:new Promise(()=>{})});
  h.effects.forEach(effect=>effect());await settle();
  assert.equal(h.saved.length,1);assert.equal(h.saved[0][2],undefined);
  h.appState('background');h.appState('active');await settle();
  assert.equal(h.reconciliations.length,1);assert.equal(h.resets[0].routes[0].name,'Home');assert.equal(h.opened(),1);
});
test('storage failure prevents opening an untracked payment', async () => {
  const h=paymentHarness({storageError:true});h.effects.forEach(effect=>effect());await settle();
  assert.equal(h.opened(),0);assert.equal(h.verifiedBodies.length,0);assert.match(JSON.stringify(h.render()),/No new payment was started/);
});
test('receipt-less process restart checks the saved order and never opens checkout automatically', async () => {
  const h=paymentHarness({fromRegistration:false,pendingPayment:{receipt:null},active:false});h.effects.forEach(effect=>effect());await settle();
  assert.equal(h.opened(),0);assert.equal(h.reconciliations.length,1);assert.equal(h.resets.length,0);assert.equal(h.verifiedBodies.length,0);
});
test('unchanged old membership and a forged reconciliation cannot confirm a renewal', async () => {
  const h=paymentHarness({sdkError:{code:2},previousPlanId:'plan_fixture',previousValidTill:'2099-01-01',reconcile:async()=>({data:{success:true,data:{verified:true,state:'paid',reference:'order_other',planId:'plan_fixture'}}})});
  h.effects.forEach(effect=>effect());await settle();assert.equal(h.resets.length,0);assert.equal(h.verifiedBodies.length,0);assert.match(JSON.stringify(h.render()),/not confirmed/);
});
test('trusted owned-order reconciliation can confirm a renewal even if SDK callback is absent', async () => {
  const h=paymentHarness({sdkError:{code:2},previousPlanId:'plan_fixture',previousValidTill:'2099-01-01',reconcile:async()=>({data:{success:true,data:{verified:true,state:'paid',reference:'order_fixture',planId:'plan_fixture'}}})});
  h.effects.forEach(effect=>effect());await settle();assert.equal(h.resets.length,1);assert.equal(h.verifiedBodies.length,0);assert.equal(h.opened(),1);
});
test('pending SDK return polls with bounded delays and cancels all timers on unmount', async () => {
  const h=paymentHarness({active:false,sdkError:{code:2}});const cleanup=h.effects.map(effect=>effect());await settle();
  for(let index=0;index<4;index++){const entry=[...h.timers][0];assert.ok(entry);h.timers.delete(entry[0]);entry[1].fn();await settle();}
  assert.equal(h.reconciliations.length,5);assert.equal(h.timers.size,0);assert.equal(h.opened(),1);
  cleanup.forEach(fn=>fn?.());h.appState('active');await settle();assert.equal(h.reconciliations.length,5);
});
test('receipt-less context survives restart, and concurrent updates cannot erase its receipt', async () => {
  const store=new Map();const load=loader({'./storage':{__esModule:true,default:{getItem:async k=>store.get(k),setItemDurable:async(k,v)=>store.set(k,v),removeItem:async k=>store.delete(k)}}});
  const service=load('src/services/paymentRecovery.js'),user={_id:'a'},order={mode:'direct',data:{id:'order_saved'},planId:'gold'};
  await service.savePendingPayment(user,order);assert.equal((await service.readPendingPayment(user)).receipt,null);
  const receipt={razorpay_payment_id:'pay_saved',razorpay_order_id:'order_saved',razorpay_signature:'fixture'};
  await Promise.all([service.savePendingPayment(user,order,receipt,true),service.savePendingPayment(user,order)]);
  const saved=await service.readPendingPayment(user);assert.equal(saved.receipt.razorpay_payment_id,'pay_saved');assert.equal(saved.verified,true);
});
test('a complete signed receipt in an SDK error is verified through the normal backend path',async()=>{
  const h=paymentHarness({sdkError:{code:2,description:JSON.stringify({metadata:{payment_id:'pay_recovered',order_id:'order_fixture',signature:'a'.repeat(64)}})}});
  h.effects.forEach(effect=>effect());await settle();assert.equal(h.verifiedBodies.length,1);assert.equal(h.verifiedBodies[0].razorpay_payment_id,'pay_recovered');assert.equal(h.resets.length,1);
});
test('an SDK error cannot fabricate a receipt from incomplete or mismatched metadata',()=>{
  const order={key:'fixture',data:{id:'order_fixture'},planId:'gold'};
  assert.equal(checkout.recoverReceiptFromSdkError(order,{metadata:{payment_id:'pay_one',order_id:'order_fixture'}}),null);
  assert.equal(checkout.recoverReceiptFromSdkError(order,{metadata:{payment_id:'pay_one',order_id:'order_other',signature:'a'.repeat(64)}}),null);
  const loop={};loop.error=loop;assert.equal(checkout.recoverReceiptFromSdkError(order,loop),null);
});
test('an unpaid checkout can be deferred without losing its reference or replacing a newer payment',async()=>{
  const store=new Map();const service=loader({'./storage':{__esModule:true,default:{getItem:async k=>store.get(k),setItemDurable:async(k,v)=>store.set(k,v),removeItem:async k=>store.delete(k)}}})('src/services/paymentRecovery.js');
  const user={_id:'one'},old={mode:'direct',planId:'old',data:{id:'order_old'}},next={mode:'trial',planId:'new',data:{id:'sub_new'}};
  await service.savePendingPayment(user,old);await service.deferUnpaidCheckout(user,old);
  assert.equal(await service.readPendingPayment(user),null);await service.savePendingPayment(user,next);
  assert.equal((await service.readSavedPayments(user)).length,2);assert.deepEqual(await service.readSavedPayments({_id:'two'}),[]);
  const receipt={razorpay_payment_id:'pay_late',razorpay_order_id:'order_old',razorpay_signature:'fixture'};
  await service.savePendingPayment(user,old,receipt,true);
  assert.equal((await service.readPendingPayment(user)).checkout.data.id,'sub_new');
  assert.equal((await service.readSavedPayments(user)).find(p=>p.checkout.data.id==='order_old').receipt.razorpay_payment_id,'pay_late');
  await service.clearPendingPayment(user,old);assert.equal((await service.readSavedPayments(user)).length,1);
  assert.equal((await service.readPendingPayment(user)).checkout.data.id,'sub_new');
});

test('defer never releases a receipt-bearing checkout or loses an old reference on a storage error',async()=>{
  for(const proof of [false,true]){
    const store=new Map();let fail=false;
    const service=loader({'./storage':{__esModule:true,default:{getItem:async k=>store.get(k),setItemDurable:async(k,v)=>{if(fail&&v==='null')throw Error('Storage full');store.set(k,v);},removeItem:async k=>store.delete(k)}}})('src/services/paymentRecovery.js');
    const user={_id:'a'},old={data:{id:'order_old'}};
    await service.savePendingPayment(user,old,proof?{razorpay_payment_id:'pay_old'}:null);fail=true;
    await assert.rejects(service.deferUnpaidCheckout(user,old));
    assert.equal((await service.readPendingPayment(user)).checkout.data.id,'order_old');
    assert.equal((await service.readSavedPayments(user)).length,1);
    await assert.rejects(service.savePendingPayment(user,{data:{id:'order_new'}}));
  }
});

test('closing an unconfirmed payment returns an existing customer to Home and keeps registration gating',async()=>{
  for(const fromRegistration of [false,true]){
    const h=paymentHarness({fromRegistration,active:false,pendingPayment:{receipt:null}});
    h.buttons()[0].props.onPress();const close=h.alerts.at(-1)[2].find(action=>action.text==='Close');close.onPress();
    assert.equal(h.resets.at(-1).routes[0].name,fromRegistration?'Subscription':'Home');
  }
});

test('an unrelated active plan cannot confirm the purchased upgrade', async () => {
  const h = paymentHarness({ profile: { activePlan: { _id: 'old-plan' }, planExpiryDate: '2099-01-01' }, response: { razorpay_order_id: 'order_fixture', razorpay_payment_id: 'pay_fixture', razorpay_signature: 'fixture' } });
  h.effects.forEach(effect => effect()); await settle();
  assert.equal(h.alerts.length, 0);
  assert.match(JSON.stringify(h.render()), /Waiting for the server/);
});

test('restarting with a pending receipt checks status without opening or charging checkout again', async () => {
  const h = paymentHarness({ pendingPayment: { receipt: { razorpay_order_id: 'order_fixture', razorpay_payment_id: 'pay_fixture', razorpay_signature: 'fixture' } } });
  h.effects.forEach(effect => effect()); await settle();
  assert.equal(h.opened(), 0);
  assert.equal(h.verifiedBodies.length, 0);
  assert.equal(h.alerts.at(-1)[0], 'Membership active');
});

test('subscription receipt follows the subscription verification endpoint contract', async () => {
  const h = paymentHarness({ mode: 'trial', response: { razorpay_subscription_id: 'sub_fixture', razorpay_payment_id: 'pay_fixture', razorpay_signature: 'fixture' } });
  h.effects.forEach(effect => effect()); await settle();
  assert.equal(h.verifiedBodies[0].razorpay_subscription_id, 'sub_fixture');
  assert.equal(h.verifiedBodies[0].razorpay_order_id, undefined);
  assert.equal(h.alerts.at(-1)[0], 'Trial / Autopay confirmed');
});

test('a paid activePlan survives cancelled autopay, but explicit admin revocation wins over stale active flags', () => {
  assert.equal(getSubscriptionInfo({ activePlan: { _id: 'paid', name: 'Gold' }, planExpiryDate: '2099-01-01', subscriptionStatus: 'cancelled' }).active, true);
  assert.equal(getSubscriptionInfo({ activePlan: null, planExpiryDate: null, subscriptionStatus: 'active', hasActivePlan: true }).active, false);
});

test('unchanged existing membership does not prove that an unverified renewal succeeded', () => {
  const profile = { activePlan: { _id: 'gold' }, planExpiryDate: '2099-01-01' };
  const order = { planId: 'gold', previousPlanId: 'gold', previousValidTill: '2099-01-01' };
  assert.equal(checkout.membershipMatchesCheckout(profile, order, true), false);
  assert.equal(checkout.membershipMatchesCheckout({ ...profile, planExpiryDate: '2099-02-01' }, order, true), true);
  assert.equal(checkout.membershipMatchesCheckout(profile, order, false), true);
});

test('durable receipt recovery survives reload, isolates accounts, and retains a newer order', async () => {
  const store = new Map();
  const mocks = { './storage': { __esModule: true, default: { getItem: async key => store.get(key), setItemDurable: async (key, value) => store.set(key, value), removeItem: async key => store.delete(key) } } };
  const recovery = loader(mocks)('src/services/paymentRecovery.js');
  const user = { _id: 'one' }, order = { key: 'public-key', data: { id: 'order_one' }, planId: 'gold', user: { email: 'private-fixture' }, token: 'secret-fixture' };
  await recovery.savePendingPayment(user, order, { razorpay_payment_id: 'pay_one', razorpay_signature: 'signature', razorpay_order_id: 'order_one' });
  assert.equal((await loader(mocks)('src/services/paymentRecovery.js').readPendingPayment(user)).receipt.razorpay_payment_id, 'pay_one');
  assert.equal(await recovery.readPendingPayment({ _id: 'two' }), null);
  assert.doesNotMatch([...store.values()][0], /private-fixture|secret-fixture/);
  await assert.rejects(recovery.savePendingPayment(user, { ...order, data: { id: 'order_two' } }, { razorpay_payment_id: 'pay_two' }), /still pending/);
  await recovery.clearPendingPayment(user, order);
  await recovery.savePendingPayment(user, { ...order, data: { id: 'order_two' } }, { razorpay_payment_id: 'pay_two' });
  await recovery.clearPendingPayment(user, order);
  assert.equal((await recovery.readPendingPayment(user)).receipt.razorpay_payment_id, 'pay_two');
  await recovery.clearPendingPayment(user, { data: { id: 'order_two' } });
  assert.equal(await recovery.readPendingPayment(user), null);
});

test('hosted checkout intercepts store and intent fallback URLs without opening a store', async () => {
  const h = paymentHarness({ hosted: true, active: false });
  const web = h.web();
  assert.equal(web.props.onShouldStartLoadWithRequest({ url: 'https://play.google.com/store/apps/details?id=upi' }), false);
  assert.equal(web.props.onShouldStartLoadWithRequest({ url: 'intent://pay?pa=fixture#Intent;scheme=upi;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore;end' }), false);
  await settle();
  assert.equal(h.openedUrls.length, 0);
  web.props.onNavigationStateChange({ url: 'https://merchant.test/success' });
  await settle();
  assert.equal(h.verifiedBodies.length, 0);
  assert.equal(h.resets.length, 0);
});

test('a hosted success URL cannot use an unrelated or unchanged plan as payment proof', async () => {
  const profile={activePlan:{_id:'plan_fixture'},planExpiryDate:'2099-01-01'};
  for(const expectedMembership of [undefined,{planId:'other'},{planId:'plan_fixture',previousPlanId:'plan_fixture',previousValidTill:'2099-01-01'}]){
    const h=paymentHarness({hosted:true,profile,expectedMembership});h.web().props.onNavigationStateChange({url:'https://merchant.test/success?razorpay_payment_id=untrusted'});await settle();assert.equal(h.resets.length,0);assert.equal(h.alerts.length,0);assert.equal(h.verifiedBodies.length,0);
  }
  const h=paymentHarness({hosted:true,profile,expectedMembership:{planId:'plan_fixture',previousPlanId:'plan_fixture',previousValidTill:'2098-01-01'}});h.web().props.onNavigationStateChange({url:'https://merchant.test/success'});await settle();assert.equal(h.resets[0].routes[0].name,'Home');assert.equal(h.alerts[0][0],'Membership active');assert.equal(h.verifiedBodies.length,0);
});
