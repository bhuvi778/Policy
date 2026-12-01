const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SignedDataVerifier, Environment, VerificationStatus } = require('@apple/app-store-server-library');
const { problem, validateConfig, separatelyManaged } = require('./policy.cjs');
const httpProblem = error => Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599;
function verificationError(error, message) {
  if (httpProblem(error)) return error;
  if (error.status === VerificationStatus.RETRYABLE_VERIFICATION_FAILURE) return problem(503, 'APPLE_CONFIRMATION_PENDING', 'App Store verification is temporarily unavailable. Restore Purchases shortly.');
  return problem(400, 'APPLE_SIGNATURE_INVALID', message);
}

module.exports = function createAppleBillingRouter({ mongoose, User, Plan, Category, Subcategory, protect, configPath = process.env.APPLE_IAP_CONFIG }) {
  if (!User.schema.path('appleMembership')) throw new Error('Install the appleMembership User schema field before mounting Apple billing.');
  const schema = mongoose.Schema;
  const Account = mongoose.models.AppleBillingAccount || mongoose.model('AppleBillingAccount', new schema({ _id: String, accountToken: { type: String, unique: true, required: true } }));
  const Ownership = mongoose.models.AppleSubscriptionOwner || mongoose.model('AppleSubscriptionOwner', new schema({ _id: String, userId: { type: schema.Types.ObjectId, ref: 'User', required: true } }));
  const Ledger = mongoose.models.ApplePurchaseLedger || mongoose.model('ApplePurchaseLedger', new schema({
    _id: String, userId: { type: schema.Types.ObjectId, ref: 'User', required: true }, productId: String, planId: schema.Types.ObjectId,
    originalTransactionId: String, transactionId: String, environment: String, purchaseDate: Number, expiresDate: Number, signedDate: Number,
    revocationDate: Number, isUpgraded: Boolean, processed: { type: Boolean, default: false },
  }, { timestamps: true }));
  const router = require('express').Router();
  let runtime;
  let processor;
  function loadRuntime() {
    if (runtime) return runtime;
    let config;
    try { config = validateConfig(JSON.parse(fs.readFileSync(configPath || '', 'utf8'))); }
    catch (error) { if (error.status) throw error; throw problem(503, 'APPLE_BILLING_NOT_CONFIGURED', 'Membership plans are temporarily unavailable. Please try again later.'); }
    const roots = ['AppleRootCA-G2.cer', 'AppleRootCA-G3.cer'].map(file => fs.readFileSync(path.join(__dirname, 'certificates', file)));
    runtime = { config, verifiers: {
      Production: new SignedDataVerifier(roots, true, Environment.PRODUCTION, config.bundleId, config.appAppleId),
      Sandbox: new SignedDataVerifier(roots, true, Environment.SANDBOX, config.bundleId),
    } };
    return runtime;
  }
  const route = fn => async (req, res) => {
    try { await fn(req, res); }
    catch (error) {
      // Do not log JWS, tokens, customer data, or raw provider exception objects.
      if (!httpProblem(error)) console.error('Apple billing request failed:', error.code || 'INTERNAL_ERROR');
      res.status(httpProblem(error) ? error.status : 503).json({ success: false, code: httpProblem(error) ? error.code : 'APPLE_CONFIRMATION_PENDING', error: httpProblem(error) ? error.message : 'Purchase confirmation is pending. Restore Purchases before paying again.' });
    }
  };
  function verifierFor(jws, notification = false) {
    if (typeof jws !== 'string' || jws.length > 64000 || jws.split('.').length !== 3) throw problem(400, 'APPLE_JWS_INVALID', 'The App Store confirmation could not be verified.');
    let hint;
    try { const payload = JSON.parse(Buffer.from(jws.split('.')[1], 'base64url').toString('utf8')); hint = notification ? payload.data?.environment || payload.summary?.environment : payload.environment; }
    catch (_) { throw problem(400, 'APPLE_JWS_INVALID', 'The App Store confirmation could not be verified.'); }
    const verifier = loadRuntime().verifiers[hint];
    if (!verifier) throw problem(400, 'APPLE_ENVIRONMENT_INVALID', 'The App Store confirmation could not be verified.');
    // The untrusted environment above only selects a verifier. No claim is used
    // for access or ownership until that verifier validates Apple's signature.
    return verifier;
  }
  async function decode(jws) {
    try { return await verifierFor(jws).verifyAndDecodeTransaction(jws); }
    catch (error) { throw verificationError(error, 'The App Store confirmation could not be verified.'); }
  }
  async function accountFor(userId) {
    try { return await Account.findOneAndUpdate({ _id: String(userId) }, { $setOnInsert: { accountToken: crypto.randomUUID() } }, { upsert: true, returnDocument: 'after' }).lean(); }
    catch (error) { if (error.code !== 11000) throw error; return Account.findById(String(userId)).lean(); }
  }
  async function catalog() {
    const { config } = loadRuntime();
    // Retired plans must remain verifiable/restorable for existing subscribers.
    const records = await Plan.find({ _id: { $in: config.products.map(p => p.planId) } }).lean();
    const allIds = [...new Set(config.products.flatMap(p => p.categoryIds))];
    const [categories, subcategories] = await Promise.all([Category.find({ _id: { $in: allIds } }).lean(), Subcategory.find({ _id: { $in: allIds } }).lean()]);
    const categoryMap = new Map([...categories, ...subcategories].map(c => [String(c._id), c]));
    return config.products.map(product => {
      const plan = records.find(p => String(p._id) === product.planId);
      if (!plan || product.categoryIds.length !== Number(plan.categoryCount || 1) || product.categoryIds.some(id => !categoryMap.has(id))) throw problem(503, 'APPLE_CATALOG_INVALID', 'Membership plans are temporarily unavailable. Please try again later.');
      return { planId: product.planId, productId: product.productId, availableForSale: plan.isActive !== false && product.availableForSale !== false, name: plan.name, features: plan.features || [], categories: product.categoryIds.map(id => ({ id, name: categoryMap.get(id).name })) };
    });
  }
  router.get('/catalog', protect, route(async (req, res) => {
    const products = await catalog();
    const account = await accountFor(req.user.id || req.user._id);
    res.json({ success: true, data: { appAccountToken: account.accountToken, subscriptionGroupId: loadRuntime().config.subscriptionGroupId, products } });
  }));
  router.post('/begin', protect, route(async (req, res) => {
    const products = await catalog();
    if (!products.some(p => p.productId === req.body.productId && p.availableForSale)) throw problem(400, 'APPLE_PRODUCT_MISMATCH', 'Reload your membership plans before purchasing.');
    const userId = req.user.id || req.user._id;
    const user = await User.findById(userId).lean();
    if (!user) throw problem(401, 'ACCOUNT_NOT_FOUND', 'Please sign in again.');
    if (separatelyManaged(user)) throw problem(409, 'MEMBERSHIP_MANAGED_SEPARATELY', 'Your existing membership is managed separately. Continue using it and contact support before changing billing.');
    const account = await accountFor(userId);
    res.json({ success: true, data: { appAccountToken: account.accountToken } });
  }));

  const processOnce = (transaction, userId) => {
    const { config } = loadRuntime();
    processor ||= require('./processor.cjs')({ User, Plan, Ownership, Ledger, accountFor, catalog, config });
    return processor(transaction, userId);
  };
  router.post('/verify', protect, route(async (req, res) => {
    const transaction = await decode(req.body.signedTransactionInfo);
    res.json(await processOnce(transaction, req.user.id || req.user._id));
  }));
  router.post('/notifications', route(async (req, res) => {
    let notification;
    try { notification = await verifierFor(req.body.signedPayload, true).verifyAndDecodeNotification(req.body.signedPayload); }
    catch (error) { throw verificationError(error, 'Invalid App Store notification.'); }
    const signedTransaction = notification.data?.signedTransactionInfo;
    if (!signedTransaction) return res.json({ success: true });
    const transaction = await decode(signedTransaction);
    const ownership = await Ownership.findById(`${transaction.environment}:${transaction.originalTransactionId}`).lean();
    const account = ownership ? await Account.findById(String(ownership.userId)).lean() : transaction.appAccountToken ? await Account.findOne({ accountToken: String(transaction.appAccountToken).toLowerCase() }).lean() : null;
    if (!account) return res.json({ success: true }); // An unbound purchase cannot grant access.
    if (!await User.exists({ _id: account._id })) return res.json({ success: true }); // Never recreate a deleted account.
    await processOnce(transaction, account._id);
    res.json({ success: true });
  }));
  return router;
};
