const { problem, transactionPolicy, applyDecision } = require('./policy.cjs');

// Accept only transactions verified by SignedDataVerifier in the HTTP router.
// Kept separate so durable processing can be exercised against a local database.
module.exports = function createTransactionProcessor({ User, Plan, Ownership, Ledger, accountFor, catalog, config }) {
  const inflight = new Map();
  async function processVerified(transaction, userId) {
    const account = await accountFor(userId);
    const ownershipId = `${transaction.environment}:${transaction.originalTransactionId}`;
    let owned = await Ownership.findById(ownershipId).lean();
    if (owned && String(owned.userId) !== String(userId)) throw problem(403, 'APPLE_ACCOUNT_MISMATCH', 'Sign in to the PolicyBhandar account used for this purchase.');
    const { product, active } = transactionPolicy(transaction, { config, userId, accountToken: account.accountToken, knownOriginalOwner: !!owned });
    await catalog(); // Verify current plan/category mappings before granting access.
    const plan = await Plan.findById(product.planId).lean();
    try { owned = await Ownership.findOneAndUpdate({ _id: ownershipId }, { $setOnInsert: { userId } }, { upsert: true, returnDocument: 'after' }).lean(); }
    catch (error) { if (error.code !== 11000) throw error; owned = await Ownership.findById(ownershipId).lean(); }
    if (String(owned.userId) !== String(userId)) throw problem(403, 'APPLE_ACCOUNT_MISMATCH', 'This subscription belongs to another PolicyBhandar account.');
    const ledgerId = `${transaction.environment}:${transaction.transactionId}`;
    let entry;
    try { entry = await Ledger.findOneAndUpdate({ _id: ledgerId }, { $setOnInsert: { userId, productId: product.productId, planId: product.planId, originalTransactionId: transaction.originalTransactionId, transactionId: transaction.transactionId, environment: transaction.environment } }, { upsert: true, returnDocument: 'after' }).lean(); }
    catch (error) { if (error.code !== 11000) throw error; entry = await Ledger.findById(ledgerId).lean(); }
    if (String(entry.userId) !== String(userId)) throw problem(403, 'APPLE_ACCOUNT_MISMATCH', 'This transaction belongs to another PolicyBhandar account.');
    const unchanged = entry.processed && entry.signedDate >= transaction.signedDate;
    if (!unchanged) {
      let applied = false;
      for (let retry = 0; retry < 5; retry++) {
        const user = await User.findById(userId).lean();
        if (!user) throw problem(401, 'ACCOUNT_NOT_FOUND', 'Please sign in again.');
        if (applyDecision(user, transaction) !== 'apply') { applied = true; break; }
        const previous = user.appleMembership;
        const filter = { _id: userId, activePlan: user.activePlan || null, planExpiryDate: user.planExpiryDate || null,
          unlockedCategories: user.unlockedCategories === undefined ? { $exists: false } : user.unlockedCategories,
          hasLeaderAccess: user.hasLeaderAccess === undefined ? { $exists: false } : user.hasLeaderAccess,
          'appleMembership.transactionId': previous?.transactionId || { $exists: false },
          'appleMembership.signedDate': previous?.signedDate ?? { $exists: false } };
        const appleMembership = { active, categoryIds: active ? product.categoryIds : [], leaderAccess: active && plan.isLeaderIncluded === true, planId: product.planId, productId: product.productId, transactionId: transaction.transactionId, originalTransactionId: transaction.originalTransactionId, environment: transaction.environment, purchaseDate: transaction.purchaseDate, signedDate: transaction.signedDate, expiresAt: new Date(transaction.expiresDate), revokedAt: transaction.revocationDate ? new Date(transaction.revocationDate) : null };
        const values = { appleMembership };
        if (active) Object.assign(values, { activePlan: product.planId, planExpiryDate: new Date(transaction.expiresDate), subscriptionType: plan.name, unlockedCategories: product.categoryIds, hasLeaderAccess: plan.isLeaderIncluded === true });
        else Object.assign(values, { activePlan: null, planExpiryDate: null, subscriptionType: 'Free', unlockedCategories: [], hasLeaderAccess: false });
        const updated = await User.updateOne(filter, { $set: values });
        if (updated.matchedCount) { applied = true; break; }
      }
      if (!applied) throw problem(503, 'APPLE_RETRY_REQUIRED', 'Membership confirmation is pending. Please restore your purchase shortly.');
      // Exact Apple timestamps make processing idempotent: replay never adds days.
      await Ledger.updateOne({ _id: ledgerId, $or: [{ signedDate: { $lte: transaction.signedDate } }, { signedDate: { $exists: false } }] }, { $set: { processed: true, purchaseDate: transaction.purchaseDate, expiresDate: transaction.expiresDate, signedDate: transaction.signedDate, revocationDate: transaction.revocationDate || null, isUpgraded: !!transaction.isUpgraded } });
    }
    const user = await User.findById(userId).lean();
    const confirmed = user?.appleMembership?.transactionId === transaction.transactionId && String(user?.activePlan || '') === product.planId && Number(new Date(user.planExpiryDate)) > Date.now() && !user.appleMembership.revokedAt;
    return { success: true, processed: true, active: !!confirmed, planId: product.planId };
  }
  function processOnce(transaction, userId) {
    const key = `${userId}:${transaction.environment}:${transaction.transactionId}:${transaction.signedDate}`;
    if (inflight.has(key)) return inflight.get(key);
    const task = processVerified(transaction, userId).finally(() => inflight.delete(key));
    inflight.set(key, task); return task;
  }
  return processOnce;
};
