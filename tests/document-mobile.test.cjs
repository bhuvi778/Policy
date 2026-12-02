const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('@babel/core');

function harness(extra = {}) {
  let cursor = 0; const states = [], alerts = [], links = [];
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children: children.flat(Infinity) } }),
    useState(initial) { const i = cursor++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }]; },
    useRef(v) { const i = cursor++; return states[i] ||= { current: v }; },
    useMemo: fn => fn(), useEffect() {},
  };
  const rn = new Proxy({ StyleSheet: { create: x => x }, NativeModules: {}, Alert: { alert: (...x) => alerts.push(x) }, Platform: { OS: 'android' }, Linking: { openURL: async x => links.push(x) } }, { get: (t, k) => t[k] || k });
  const overrides = { react: React, 'react-native': rn, 'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '../context/AuthContext': { useAuth: () => ({ user: {} }) }, '../services/api': { BASE_URL: 'https://api.test' },
    '../services/downloads': {}, '../services/materialServiceTree': { getDefaultMaterialServiceTree: () => [] },
    '../services/localCredentials': { saveRegistrationPassword: async () => {} }, ...extra };
  const modules = new Map();
  function load(file) {
    const filename = path.resolve(__dirname, '..', file);
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} }; modules.set(filename, module);
    const code = babel.transformSync(fs.readFileSync(filename, 'utf8'), { configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs'] }).code;
    new Function('require', 'module', 'exports', code)(id => {
      if (Object.hasOwn(overrides, id)) return overrides[id];
      if (/components\//.test(id)) return { __esModule: true, default: path.basename(id) };
      if (/vector-icons/.test(id)) return { __esModule: true, default: 'Icon' };
      if (id.startsWith('.')) return load(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(filename), id + '.js')));
      return require(id);
    }, module, module.exports);
    return module.exports;
  }
  return { load, alerts, links, render(Component, props = {}) { cursor = 0; return Component(props); } };
}
function all(node) { return !node || typeof node !== 'object' ? [] : [node, ...(node.props?.children || []).flatMap(all)]; }
const text = node => (node?.props?.children || []).map(x => typeof x === 'object' ? text(x) : typeof x === 'boolean' ? '' : x).join('');

for (const title of ['Health', 'Life', 'Motor', 'Non-Motor', 'Mutual Fund', 'Mixed brochures / PDF']) {
  test(`${title}: image action opens the shared in-app editor`, () => {
    const h = harness(); const Screen = h.load('src/screens/MediaViewerScreen.js').default;
    const item = { id: 'poster', type: 'banner', url: 'https://cdn.test/poster.jpg' };
    const props = { route: { params: { item, title } }, navigation: {} };
    let tree = h.render(Screen, props);
    const action = all(tree).find(n => n.props?.testID === 'media-edit-action');
    assert.equal(action.props.accessibilityLabel, 'Edit Banner');
    action.props.onPress(); tree = h.render(Screen, props);
    assert.equal(all(tree).find(n => n.type === 'RecipientSheet').props.visible, true);
    assert.equal(all(tree).find(n => n.type === 'RecipientSheet').props.item, item);
    assert.deepEqual(h.links, []);
  });
}
test('PDF keeps Open File; it is never fed to the image editor', async () => {
  const h = harness(), Screen = h.load('src/screens/MediaViewerScreen.js').default;
  const tree = h.render(Screen, { route: { params: { item: { url: 'https://cdn.test/terms.pdf', type: 'PDF' } } }, navigation: {} });
  assert.equal(all(tree).some(n => n.type === 'RecipientSheet'), false);
  await all(tree).find(n => n.props?.testID === 'media-edit-action').props.onPress();
  assert.deepEqual(h.links, ['https://cdn.test/terms.pdf']);
});

for (const role of ['Agent', 'Leader']) for (const trialConfirmed of [true, false]) {
  test(`${role} registration without LIC: ${trialConfirmed ? 'confirmed trial opens onboarding' : 'missing trial is never fabricated'}`, async () => {
    const calls = [], routes = [], logins = [];
    const trial = { granted: true, status: 'active', startsAt: new Date(Date.now() - 1000).toISOString(), endsAt: new Date(Date.now() + 86400000).toISOString(), dailyDownloadLimit: 5 };
    const h = harness({ '../context/AuthContext': { useAuth: () => ({ login: async (...x) => logins.push(x) }) }, '../services/api': {
      setAuthToken() {}, completeProfile: async body => { calls.push(body); return { data: { user: { id: 'new' } } }; }, getProfile: async () => ({ data: { user: { id: 'new', ...(trialConfirmed ? { trial } : {}) } } }),
    } });
    const Screen = h.load('src/screens/RegisterScreen.js').default;
    const props = { route: { params: { mobile: '9000000000', token: 'fixture', signupPassword: 'fixture-password' } }, navigation: { replace: (...x) => routes.push(x) } };
    let tree = h.render(Screen, props);
    for (const [label, value] of [['Full Name *', 'Fixture Advisor'], ['DOB * (DD-MM-YYYY)', '01-01-1990'], ['Area Pin Code *', '110001']]) {
      const field = all(tree).find(n => n.props?.label === label); assert.ok(field, label); field.props.onChangeText(value);
    }
    const choice = all(tree).find(n => n.type === 'TouchableOpacity' && text(n) === role); assert.ok(choice); choice.props.onPress();
    tree = h.render(Screen, props);
    assert.equal(all(tree).some(n => /LIC Branch/i.test(n.props?.label || '')), false);
    const submit = all(tree).find(n => n.type === 'TouchableOpacity' && text(n) === 'Submit').props.onPress;
    await Promise.all([submit(), submit()]);
    assert.equal(calls.length, 1, JSON.stringify(h.alerts)); assert.equal('licBranch' in calls[0], false);
    assert.equal(calls[0].role, role); assert.equal(logins[0][0].trial, trialConfirmed ? trial : undefined); assert.equal(routes[0][0], trialConfirmed ? 'Onboarding' : 'Subscription');
    assert.equal(routes[0][1].registrationTrialUnconfirmed, !trialConfirmed);
  });
}
test('watermark inputs stay finite, bounded and preserve name/mobile', () => {
  const h = harness(), f = h.load('src/utils/personalWatermark.js');
  const value = f.normalizePersonalWatermark({ text: 'Advisor\n9000000000', x: Infinity, y: 1, size: -3, opacity: NaN, color: 'url(bad)', mode: 'ticker' });
  assert.deepEqual([value.text, value.x, value.y, value.size, value.opacity, value.color], ['Advisor 9000000000', 0.5, 0.8, 0.025, 0.18, '#111111']);
  assert.match(f.defaultPersonalWatermark({ name: 'Advisor', mobile: '9000000000' }).text, /Advisor.*9000000000/);
  assert.equal(f.personalWatermarkPayload({ enabled: false }).includeWatermark, false);
});
test('a trial already expired at app startup prompts once and a paid plan suppresses it', () => {
  const { createTrialExpiryWatcher } = harness().load('src/services/trialExpiry.js');
  let count = 0, user = { id: 'a', trial: { granted: true, status: 'active', startsAt: '2020-01-01', endsAt: '2020-01-16' } };
  const watcher = createTrialExpiryWatcher({ getUser: () => user, onExpire: () => count++ });
  watcher.update(); watcher.update(); assert.equal(count, 1);
  user = { ...user, id: 'b', activePlan: { id: 'paid' }, planExpiryDate: '2099-01-01' };
  watcher.update(); assert.equal(count, 1); watcher.close();
});
test('watermark controls update color and opacity, bound movement and allow disabling', () => {
  const h = harness(); const Controls = h.load('src/components/PersonalWatermarkControls.js').default;
  let next;
  const render = value => h.render(Controls, { value, video: true, onChange: v => { next = v; } });
  let tree = render({ text: 'Advisor 9000000000', y: 0.8, opacity: 0.6 });
  all(tree).find(n => n.type === 'TouchableOpacity' && text(n) === '↓').props.onPress(); assert.equal(next.y, 0.8);
  all(tree).find(n => n.props?.accessibilityLabel === 'Watermark color #FFFFFF').props.onPress(); assert.equal(next.color, '#FFFFFF');
  tree = render(next); all(tree).find(n => n.type === 'TouchableOpacity' && text(n) === 'Scrolling ticker').props.onPress(); assert.equal(next.mode, 'ticker');
  tree = render(next); all(tree).find(n => n.props?.accessibilityRole === 'checkbox').props.onPress(); assert.equal(next.enabled, false);
});
test('trial expiry notifies once, never grants malformed access, paid conversion cancels the timer', () => {
  const h = harness(), { getSubscriptionInfo } = h.load('src/utils/subscriptionInfo.js');
  const { createTrialExpiryWatcher } = h.load('src/services/trialExpiry.js');
  const base = Date.now(), trial = { granted: true, status: 'active', startsAt: new Date(base - 1000).toISOString(), endsAt: new Date(base + 60000).toISOString(), dailyDownloadLimit: 5 };
  let clock = base, user = { id: 'a', activePlan: null, trial }, notices = 0, timer, cancelled = 0;
  const watcher = createTrialExpiryWatcher({ getUser: () => user, now: () => clock, schedule: fn => { timer = fn; return 1; }, cancel: () => cancelled++, onExpire: () => notices++ });
  watcher.update(); assert.equal(getSubscriptionInfo(user).isTrial, true);
  clock += 60000; timer(); watcher.update(); assert.equal(notices, 1);
  user = { ...user, id: 'b', activePlan: { id: 'paid', name: 'Admin plan' } }; watcher.update(); assert.ok(cancelled); assert.equal(notices, 1); watcher.close();
  assert.equal(getSubscriptionInfo({ trial: { granted: true, status: 'active' } }).active, false);
  assert.equal(getSubscriptionInfo({ trial: { ...trial, granted: false } }).active, false);
  assert.equal(getSubscriptionInfo({ subscription: { id: 'mandate', status: 'authenticated' } }).active, false);
  assert.equal(getSubscriptionInfo({ subscription: { id: 'mandate', status: 'trialing' } }).active, false);
  assert.equal(getSubscriptionInfo({ activePlan: { id: 'paid', name: 'Paid' }, subscriptionStatus: 'authenticated', trial }).isTrial, false);
});
