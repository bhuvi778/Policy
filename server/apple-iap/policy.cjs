const problem = (status, code, message) => Object.assign(new Error(message), { status, code });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const objectId = /^[0-9a-f]{24}$/i;
const id = value => String(value?._id || value || '');

function validateConfig(config) {
  if (config?.enabled !== true || config.bundleId !== 'com.policybhandar' || !Number.isSafeInteger(config.appAppleId) || config.appAppleId <= 0 || !/^\d+$/.test(config.subscriptionGroupId || '') || !Array.isArray(config.products) || !config.products.length) {
    throw problem(503, 'APPLE_BILLING_NOT_CONFIGURED', 'Membership plans are temporarily unavailable. Please try again later.');
  }
  const productIds = new Set(), planIds = new Set();
  for (const product of config.products) {
    if (!/^com\.policybhandar\.[A-Za-z0-9_.-]+$/.test(product.productId || '') || !objectId.test(product.planId || '') || !Array.isArray(product.categoryIds) || !product.categoryIds.length || product.categoryIds.some(c => !objectId.test(c)) || new Set(product.categoryIds).size !== product.categoryIds.length || productIds.has(product.productId) || planIds.has(product.planId)) {
      throw problem(503, 'APPLE_CATALOG_INVALID', 'Membership plans are temporarily unavailable. Please try again later.');
    }
    productIds.add(product.productId); planIds.add(product.planId);
  }
  if (!Array.isArray(config.sandboxUserIds) || config.sandboxUserIds.some(value => !objectId.test(value))) throw problem(503, 'APPLE_SANDBOX_CONFIG_INVALID', 'Membership plans are temporarily unavailable.');
  return config;
}

function transactionPolicy(transaction, { config, userId, accountToken, knownOriginalOwner = false, now = Date.now() }) {
  // Called only after Apple's SignedDataVerifier has verified the JWS chain,
  // signature, environment, bundle and app id. Client-decoded JSON is never used.
  const product = config.products.find(p => p.productId === transaction.productId);
  if (!product || transaction.bundleId !== config.bundleId || transaction.type !== 'Auto-Renewable Subscription' || transaction.subscriptionGroupIdentifier !== config.subscriptionGroupId) throw problem(400, 'APPLE_PRODUCT_MISMATCH', 'This purchase does not match a PolicyBhandar membership.');
  if (!['Production', 'Sandbox'].includes(transaction.environment)) throw problem(400, 'APPLE_ENVIRONMENT_INVALID', 'This purchase environment is not supported.');
  if (transaction.environment === 'Sandbox' && !config.sandboxUserIds.includes(String(userId))) throw problem(403, 'APPLE_SANDBOX_ACCOUNT_REQUIRED', 'This account is not enabled for App Store testing.');
  if (!uuid.test(accountToken || '') || (transaction.appAccountToken ? String(transaction.appAccountToken).toLowerCase() !== accountToken.toLowerCase() : !knownOriginalOwner)) throw problem(403, 'APPLE_ACCOUNT_MISMATCH', 'Sign in to the PolicyBhandar account used for this purchase.');
  if (!/^\d{5,30}$/.test(transaction.transactionId || '') || !/^\d{5,30}$/.test(transaction.originalTransactionId || '') || !Number.isFinite(transaction.purchaseDate) || !Number.isFinite(transaction.expiresDate) || !Number.isFinite(transaction.signedDate) || transaction.purchaseDate > now + 300000 || transaction.expiresDate <= transaction.purchaseDate) throw problem(400, 'APPLE_TRANSACTION_INVALID', 'The App Store transaction could not be confirmed.');
  return { product, active: !transaction.revocationDate && !transaction.isUpgraded && transaction.expiresDate > now };
}

function sameAppleAssignment(user) {
  const apple = user?.appleMembership;
  if (!apple) return false;
  const currentCategories = (user.unlockedCategories || []).map(id).sort().join(',');
  const grantedCategories = (apple.categoryIds || []).map(id).sort().join(',');
  if (currentCategories !== grantedCategories || !!user.hasLeaderAccess !== !!apple.leaderAccess) return false;
  return apple.active === false ? !user.activePlan && !user.planExpiryDate
    : id(user.activePlan) === id(apple.planId) && Number(new Date(user.planExpiryDate)) === Number(new Date(apple.expiresAt));
}
function separatelyManaged(user, now = Date.now()) {
  if (user.appleMembership) return !sameAppleAssignment(user);
  return !!user.activePlan && (!user.planExpiryDate || Number(new Date(user.planExpiryDate)) > now);
}
function applyDecision(user, transaction) {
  if (separatelyManaged(user)) return 'preserve-other-membership';
  const current = user.appleMembership;
  if (current && Number(current.purchaseDate) > transaction.purchaseDate) return 'ignore-older';
  if (current && current.transactionId === transaction.transactionId && Number(current.signedDate) > transaction.signedDate) return 'ignore-older';
  return 'apply';
}
module.exports = { problem, validateConfig, transactionPolicy, separatelyManaged, applyDecision, sameAppleAssignment };
