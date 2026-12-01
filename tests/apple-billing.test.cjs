const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('@babel/core');
function load(file, mocks = {}) {
  const module = { exports: {} };
  const { code } = babel.transformSync(fs.readFileSync(file, 'utf8'), { configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs'] });
  new Function('require','module','exports', code)(id => Object.hasOwn(mocks,id) ? mocks[id] : id.startsWith('.') ? load(path.resolve(path.dirname(file),id+'.js'),mocks) : require(id),module,module.exports);
  return module.exports;
}
const billing = load('src/services/appleBilling.js', { './storage': { __esModule:true, default:{} } });
const token = 'f7596e4e-6f2d-4ab4-941b-7ed1e62ef841';
const productId = 'com.policybhandar.test.monthly';
const receipt = extra => ({ id:'123456789', productId, store:'apple', purchaseState:'purchased', purchaseToken:'fixture-signed-token', appAccountToken:token, ...extra });
const tick = async () => { for(let i=0;i<15;i++) await new Promise(r=>setImmediate(r)); };
function harness(options = {}) {
  let callback, failure, current = true;
  const events=[], states=[], saved=new Map();
  const product = { id:productId, platform:'ios', type:'subs', displayPrice:'₹249.00', subscriptionGroupIdIOS:'123456', subscriptionPeriodNumberIOS:'1', subscriptionPeriodUnitIOS:'month' };
  const catalog={appAccountToken:token, subscriptionGroupId:'123456', products:[{productId,planId:'plan',...options.plan}]};
  const native={ purchaseUpdatedListener:cb=>{callback=cb;return {remove:()=>events.push('remove')};},purchaseErrorListener:cb=>{failure=cb;return{remove(){}};},
    initConnection:async()=>true,endConnection:async()=>{},fetchProducts:async()=>[{...product,...options.product}],getAvailablePurchases:async()=>options.available||[],getPendingTransactionsIOS:async()=>[],
    syncIOS:async()=>events.push('sync'),requestPurchase:async data=>{events.push(['request',data]);},finishTransaction:async()=>events.push('finish'),...options.native };
  const api={getAppleBillingCatalog:async()=>({data:{data:catalog}}),prepareApplePurchase:async()=>({data:{data:{appAccountToken:token}}}),verifyApplePurchase:async()=>{events.push('verify');if(options.verify) return options.verify();return {data:{success:true,processed:true,active:true,planId:'plan'}};},...options.api};
  const service=billing.createAppleBilling({native,api,user:{_id:'user'},token:'auth-secret',isCurrent:()=>current,onState:s=>states.push(s),
    handleUnauthorized:async error=>{if(error.status===401){events.push('unauthorized');return true;}return false;},
    refreshProfile:async()=>{events.push('profile');return options.profile || {activePlan:{_id:'plan'},planExpiryDate:'2099-01-01'};},
    storage:{getItem:async key=>saved.get(key),setItemDurable:async(key,value)=>saved.set(key,value)} });
  return {service,events,states,saved,callback:p=>callback(p),failure:e=>failure(e),expire:()=>current=false};
}
test('Apple prices and periods come from native products, never backend amounts or another group',async()=>{
  const h=harness();const plans=await h.service.start();assert.equal(plans[0].priceLabel,'₹249.00');assert.equal(plans[0].periodLabel,'1 month');
  const wrong=harness({product:{subscriptionGroupIdIOS:'other'}});assert.deepEqual(await wrong.service.start(),[]);await wrong.service.buy(productId);assert.equal(wrong.events.some(Array.isArray),false);
});
test('Buy Now prepares account ownership, opens Apple and waits for verified outcome before finish/access',async()=>{
  const h=harness();await h.service.start();await h.service.buy(productId);await h.service.buy(productId);
  const requests=h.events.filter(Array.isArray);assert.equal(requests.length,1);assert.equal(requests[0][1].request.apple.sku,productId);assert.equal(requests[0][1].request.apple.andDangerouslyFinishTransactionAutomatically,false);
  assert.equal(h.events.includes('finish'),false);h.callback(receipt());await tick();assert.deepEqual(h.events.slice(-3),['verify','finish','profile']);assert.equal(h.states.at(-1).phase,'active');
  assert.ok([...h.saved.values()].every(value=>!value.includes('fixture-signed-token')&&!value.includes('auth-secret')));
});
test('duplicate StoreKit events share verification and are finished only after server acknowledgement',async()=>{
  let resolve;const wait=new Promise(r=>resolve=r);const h=harness({verify:()=>wait});await h.service.start();h.callback(receipt());h.callback(receipt());await tick();assert.equal(h.events.filter(e=>e==='verify').length,1);assert.equal(h.events.includes('finish'),false);
  resolve({data:{success:true,processed:true,active:true,planId:'plan'}});await tick();assert.equal(h.events.filter(e=>e==='finish').length,1);
});
test('network failures leave transaction unfinished and Restore reconciles it before another charge',async()=>{
  let failed=true;const h=harness({available:[receipt()],verify:async()=>{if(failed)throw Error('offline');return{data:{success:true,processed:true,active:true,planId:'plan'}};}});
  await h.service.start();assert.equal(h.events.includes('finish'),false);assert.match([...h.saved.values()][0],/123456789/);await h.service.buy(productId);assert.equal(h.events.some(Array.isArray),false);assert.match(h.states.at(-1).message,/Restore Purchases/);failed=false;await h.service.restore();assert.equal(h.states.at(-1).phase,'active');assert.equal(h.events.includes('sync'),true);assert.equal(h.events.some(Array.isArray),false);
});
test('cancel/deferred/pending never activate access or finish a transaction',async()=>{
  const h=harness();await h.service.start();h.callback(receipt({purchaseState:'pending'}));await tick();assert.equal(h.states.at(-1).phase,'awaiting-apple');
  h.failure({code:'user-cancelled'});await tick();assert.equal(h.states.at(-1).phase,'cancelled');h.failure({code:'deferred-payment'});await tick();assert.equal(h.states.at(-1).phase,'awaiting-apple');assert.equal(h.events.includes('verify'),false);assert.equal(h.events.includes('finish'),false);
});
test('wrong account/product/missing signed receipt and stale callbacks never verify or unlock',async()=>{
  for(const extra of [{appAccountToken:'046cce35-cc37-43df-becb-140be7d91724'},{productId:'other'},{purchaseToken:''},{store:'google'}]){
    const h=harness();await h.service.start();h.callback(receipt(extra));await tick();assert.equal(h.events.includes('verify'),false);assert.equal(h.events.includes('finish'),false);
  }
  const h=harness();await h.service.start();h.expire();h.callback(receipt());await tick();assert.equal(h.events.includes('verify'),false);
});
test('401 and incomplete verification do not consume paid transactions',async()=>{
  for(const verify of [async()=>{throw Object.assign(Error('expired'),{status:401});},async()=>({data:{success:true,processed:false}})]){
    const h=harness({verify});await h.service.start();h.callback(receipt());await tick();assert.equal(h.events.includes('finish'),false);assert.equal(h.states.some(s=>s.phase==='active'),false);
  }
});
test('server acknowledgement does not display false success for stale or different profile plan',async()=>{
  const h=harness({profile:{activePlan:{_id:'other'},planExpiryDate:'2099-01-01'}});await h.service.start();h.callback(receipt());await tick();assert.equal(h.states.at(-1).phase,'pending-activation');
});
test('logout during server verification cannot finish or publish access in a new session',async()=>{
  let resolve;const wait=new Promise(r=>resolve=r);const h=harness({verify:()=>wait});await h.service.start();h.callback(receipt());await tick();h.expire();resolve({data:{success:true,processed:true,active:true,planId:'plan'}});await tick();assert.equal(h.events.includes('finish'),false);assert.equal(h.events.includes('profile'),false);assert.equal(h.states.some(s=>s.phase==='active'),false);
});
test('expired unfinished receipts reconcile and an existing external plan prevents opening Apple checkout',async()=>{
  const h=harness({native:{getPendingTransactionsIOS:async()=>[receipt()]},verify:async()=>({data:{success:true,processed:true,active:false,planId:'plan'}})});await h.service.start();assert.equal(h.events.includes('finish'),true);assert.equal(h.states.at(-1).phase,'checked');
  const existing=harness({api:{prepareApplePurchase:async()=>{throw Error('Existing membership is managed separately');}}});await existing.service.start();await existing.service.buy(productId);assert.equal(existing.events.some(Array.isArray),false);assert.match(existing.states.at(-1).message,/managed separately/);
});
test('retired products remain restorable without being offered for purchase',async()=>{
  const h=harness({plan:{availableForSale:false},available:[receipt()]});assert.deepEqual(await h.service.start(),[]);assert.ok(h.events.includes('finish'));assert.equal(h.states.at(-1).phase,'active');
});
test('native platform wiring excludes Razorpay on iOS and Apple billing on Android',()=>{
  const config=require('../react-native.config.js');assert.equal(config.dependencies['react-native-razorpay'].platforms.ios,null);assert.equal(config.dependencies['react-native-iap'].platforms.android,null);
  const identity=()=>({type:'AppleBilling'});
  for(const name of ['SubscriptionPlansScreen','PaymentWebViewScreen'])assert.equal(load(`src/screens/${name}.ios.js`,{'./AppleMembershipScreen':{__esModule:true,default:identity}}).default,identity);
  for(const filename of ['src/screens/SubscriptionPlansScreen.js','src/screens/PaymentWebViewScreen.js']){
    // Route wrapper must switch before loading any Android checkout component.
    const source=fs.readFileSync(filename,'utf8');assert.match(source,/Platform\??\.OS === 'ios'/);assert.match(source,/require\('\.\/AppleMembershipScreen'\)/);
  }
});
test('release guard rejects missing products, unverified purchase tests and stale native dependencies',()=>{
  const {assess}=require('../scripts/check-ios-iap-release.cjs');const actual=require('../ios/apple-billing-release.json');assert.ok(assess(actual,'').length>=10);
  const ready={...actual,appAppleId:123456,subscriptionGroupId:'123',products:[{productId,planId:'012345678901234567890123',status:'READY_TO_SUBMIT'}],verifiedAt:new Date().toISOString()};for(const key of Object.keys(ready))if(ready[key]===false)ready[key]=true;
  assert.deepEqual(assess(ready,'NitroIap (17.6.1)\nNitroModules'),[]);assert.ok(assess(ready,'NitroIap (17.6.1)\nNitroModules\nRNRazorpay').length);
});
