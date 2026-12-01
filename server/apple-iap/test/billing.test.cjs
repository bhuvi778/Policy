const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');
const express = require('express');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { validateConfig, transactionPolicy, separatelyManaged, applyDecision } = require('../policy.cjs');
const createProcessor = require('../processor.cjs');
const createRouter = require('../index.cjs');
let mongo, server, temp, User, Plan, Category, Ownership, Ledger, Account, processPurchase, config, url;
const accountToken = 'f7596e4e-6f2d-4ab4-941b-7ed1e62ef841';
const userId = '012345678901234567890001', otherId = '012345678901234567890002';
const planId = '012345678901234567890003', categoryId = '012345678901234567890004';
const now = Date.now();
let serial = 1000000;
function transaction(extra = {}) {
  const tx = String(++serial);
  return { transactionId:tx, originalTransactionId:tx, productId:'com.policybhandar.fixture.monthly', bundleId:'com.policybhandar', subscriptionGroupIdentifier:'123456', environment:'Production', type:'Auto-Renewable Subscription', appAccountToken:accountToken, purchaseDate:now-1000, expiresDate:now+86400000, signedDate:now, ...extra };
}
async function reset(extra={}) {
  await Promise.all([User.deleteMany({}),Ownership.deleteMany({}),Ledger.deleteMany({}),Account.deleteMany({})]);
  await User.create({_id:userId,unlockedCategories:[],hasLeaderAccess:false,...extra});
}
before(async()=>{
  mongo=await MongoMemoryServer.create({instance:{launchTimeout:60000}});await mongoose.connect(mongo.getUri());
  const schema=new mongoose.Schema({activePlan:mongoose.Schema.Types.ObjectId,planExpiryDate:Date,subscriptionType:String,unlockedCategories:[mongoose.Schema.Types.ObjectId],hasLeaderAccess:Boolean});
  require('../user-schema.cjs')(schema,mongoose);User=mongoose.model('User',schema);
  Plan=mongoose.model('Plan',new mongoose.Schema({name:String,categoryCount:Number,isActive:Boolean,isLeaderIncluded:Boolean,features:[String]}));
  Category=mongoose.model('Category',new mongoose.Schema({name:String}));const Subcategory=mongoose.model('Subcategory',new mongoose.Schema({name:String}));
  await Plan.create({_id:planId,name:'Fixture',categoryCount:1,isActive:true,isLeaderIncluded:true});await Category.create({_id:categoryId,name:'Fixture Content'});
  config=validateConfig({enabled:true,bundleId:'com.policybhandar',appAppleId:123456,subscriptionGroupId:'123456',sandboxUserIds:[userId],products:[{productId:'com.policybhandar.fixture.monthly',planId,categoryIds:[categoryId]}]});
  temp=fs.mkdtempSync(path.join(os.tmpdir(),'policybhandar-iap-test-'));const configPath=path.join(temp,'catalog.json');fs.writeFileSync(configPath,JSON.stringify(config));
  const app=express();app.use(express.json());
  app.use('/apple',createRouter({mongoose,User,Plan,Category,Subcategory,protect:(req,res,next)=>{req.user={_id:userId};next();},configPath}));
  app.use('/unconfigured',createRouter({mongoose,User,Plan,Category,Subcategory,protect:(req,res,next)=>{req.user={_id:userId};next();},configPath:path.join(temp,'missing.json')}));
  Ownership=mongoose.models.AppleSubscriptionOwner;Ledger=mongoose.models.ApplePurchaseLedger;Account=mongoose.models.AppleBillingAccount;
  await Promise.all([Ownership.init(),Ledger.init(),Account.init()]);
  processPurchase=createProcessor({User,Plan,Ownership,Ledger,config,catalog:async()=>{},accountFor:async()=>({accountToken})});
  server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));url=`http://127.0.0.1:${server.address().port}`;
}, {timeout:180000});
after(async()=>{if(server)await new Promise(r=>server.close(r));await mongoose.disconnect();if(mongo)await mongo.stop();if(temp)fs.rmSync(temp,{recursive:true,force:true});});
test('catalog rejects placeholder IDs and duplicate products/categories',()=>{
  for(const extra of [{appAppleId:null},{subscriptionGroupId:''},{products:[]},{products:[{...config.products[0],categoryIds:[]}]},{products:[config.products[0],config.products[0]]}]) assert.throws(()=>validateConfig({...config,...extra}));
});
test('signed receipt policy binds product, account, group, environment and test account',()=>{
  for(const extra of [{appAccountToken:'046cce35-cc37-43df-becb-140be7d91724'},{bundleId:'other'},{productId:'other'},{subscriptionGroupIdentifier:'other'},{type:'Consumable'},{environment:'Xcode'},{transactionId:'fake'},{expiresDate:0}]) assert.throws(()=>transactionPolicy(transaction(extra),{config,userId,accountToken}));
  assert.throws(()=>transactionPolicy(transaction({environment:'Sandbox'}),{config,userId:otherId,accountToken}));
  assert.equal(transactionPolicy(transaction({environment:'Sandbox'}),{config,userId,accountToken}).active,true);
  assert.throws(()=>transactionPolicy(transaction({appAccountToken:undefined}),{config,userId,accountToken}));
  assert.equal(transactionPolicy(transaction({appAccountToken:undefined}),{config,userId,accountToken,knownOriginalOwner:true}).active,true);
});
test('durable replay is idempotent and grants actual category access with exact Apple expiry',async()=>{
  await reset();const tx=transaction();const first=await processPurchase(tx,userId);const second=await processPurchase(tx,userId);assert.equal(first.active,true);assert.equal(second.active,true);
  const user=await User.findById(userId).lean();assert.equal(String(user.activePlan),planId);assert.deepEqual(user.unlockedCategories.map(String),[categoryId]);assert.equal(user.hasLeaderAccess,true);assert.equal(+user.planExpiryDate,tx.expiresDate);assert.equal(await Ledger.countDocuments(),1);
});
test('parallel replicas cannot double grant or bind a transaction to another app account',async()=>{
  await reset();await User.create({_id:otherId});const tx=transaction();
  const second=createProcessor({User,Plan,Ownership,Ledger,config,catalog:async()=>{},accountFor:async()=>({accountToken})});
  await Promise.all([processPurchase(tx,userId),second(tx,userId),processPurchase(tx,userId)]);assert.equal(await Ledger.countDocuments(),1);assert.equal(await Ownership.countDocuments(),1);
  await assert.rejects(processPurchase(tx,otherId),e=>e.status===403);assert.equal((await User.findById(otherId)).activePlan,undefined);
});
test('older renewals cannot shorten newer membership and old refunds cannot revoke current renewal',async()=>{
  await reset();const old=transaction({purchaseDate:now-50000,expiresDate:now+10000});const renewal=transaction({originalTransactionId:old.originalTransactionId,purchaseDate:now-100,expiresDate:now+200000,signedDate:now+10});
  await processPurchase(renewal,userId);await processPurchase(old,userId);await processPurchase({...old,revocationDate:now,signedDate:now+20},userId);
  const user=await User.findById(userId).lean();assert.equal(+user.planExpiryDate,renewal.expiresDate);assert.equal(user.appleMembership.transactionId,renewal.transactionId);
});
test('refund removes only Apple-assigned access and later verified renewal can resume',async()=>{
  await reset();const tx=transaction();await processPurchase(tx,userId);const refunded={...tx,revocationDate:now,signedDate:now+10};assert.equal((await processPurchase(refunded,userId)).active,false);
  let user=await User.findById(userId).lean();assert.equal(user.activePlan,null);assert.equal(user.hasLeaderAccess,false);assert.deepEqual(user.unlockedCategories,[]);assert.equal(separatelyManaged(user),false);
  const renewal=transaction({originalTransactionId:tx.originalTransactionId,purchaseDate:now-10,signedDate:now+20});assert.equal((await processPurchase(renewal,userId)).active,true);
});
test('existing admin assignments and later admin overrides survive replay/refund',async()=>{
  const adminPlan='012345678901234567890009';await reset({activePlan:adminPlan,planExpiryDate:new Date(now+999999),unlockedCategories:[categoryId],hasLeaderAccess:false});const tx=transaction();
  assert.equal((await processPurchase(tx,userId)).active,false);assert.equal(String((await User.findById(userId)).activePlan),adminPlan);
  await reset();await processPurchase(tx,userId);await User.updateOne({_id:userId},{$set:{activePlan:adminPlan,planExpiryDate:new Date(now+999999),hasLeaderAccess:false}});
  await processPurchase({...tx,revocationDate:now,signedDate:now+10},userId);assert.equal(String((await User.findById(userId)).activePlan),adminPlan);
});
test('expired unowned assignments do not permanently block a subsequent Apple renewal',async()=>{
  await reset({activePlan:planId,planExpiryDate:new Date(now-100000)});await processPurchase(transaction({purchaseDate:now-500000,expiresDate:now-200000}),userId);
  assert.equal(separatelyManaged(await User.findById(userId).lean()),false);assert.equal((await processPurchase(transaction(),userId)).active,true);
});
test('failed storage acknowledgement is retriable and never falsely reports processed',async()=>{
  await reset();const tx=transaction();const failure=createProcessor({User,Plan,Ownership,Ledger:{findOneAndUpdate(){throw Error('database unavailable');}},config,catalog:async()=>{},accountFor:async()=>({accountToken})});
  await assert.rejects(failure(tx,userId),/database unavailable/);assert.equal((await User.findById(userId)).activePlan,undefined);assert.equal((await processPurchase(tx,userId)).active,true);
});
test('missing catalog safely returns 503 and live catalog supports account-bound begin',async()=>{
  await reset();let response=await fetch(url+'/unconfigured/catalog');assert.equal(response.status,503);response=await fetch(url+'/apple/catalog');assert.equal(response.status,200);const data=await response.json();assert.match(data.data.appAccountToken,/^[0-9a-f-]{36}$/);assert.equal(data.data.products[0].categories[0].id,categoryId);
  response=await fetch(url+'/apple/begin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({productId:config.products[0].productId})});assert.equal(response.status,200);
  await User.updateOne({_id:userId},{$set:{activePlan:planId,planExpiryDate:new Date(now+100000)}});response=await fetch(url+'/apple/begin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({productId:config.products[0].productId})});assert.equal(response.status,409);
});
test('real Apple verifier rejects forged JWS on both client verify and notification endpoints',async()=>{
  await reset();const forged=Buffer.from(JSON.stringify({alg:'ES256',x5c:[]})).toString('base64url')+'.'+Buffer.from(JSON.stringify(transaction())).toString('base64url')+'.ZmFrZQ';
  let response=await fetch(url+'/apple/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({signedTransactionInfo:forged})});assert.equal(response.status,400);assert.equal((await response.json()).code,'APPLE_SIGNATURE_INVALID');
  const notification=Buffer.from(JSON.stringify({alg:'ES256'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({data:{environment:'Production',signedTransactionInfo:forged}})).toString('base64url')+'.ZmFrZQ';
  response=await fetch(url+'/apple/notifications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({signedPayload:notification})});assert.equal(response.status,400);assert.equal(await Ledger.countDocuments(),0);assert.equal((await User.findById(userId)).activePlan,undefined);
});
