const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function assess(config, lock = '', now = Date.now()) {
  const missing = [];
  if (config.bundleId !== 'com.policybhandar' || !Number.isSafeInteger(config.appAppleId) || config.appAppleId <= 0) missing.push('App Store Connect numeric app id / bundle id');
  if (!/^\d+$/.test(config.subscriptionGroupId || '')) missing.push('Apple subscription group id');
  if (!Array.isArray(config.products) || !config.products.length || config.products.some(p => !/^com\.policybhandar\./.test(p.productId || '') || !/^[0-9a-f]{24}$/i.test(p.planId || '') || !['READY_TO_SUBMIT', 'APPROVED'].includes(p.status))) missing.push('Real Apple products mapped to backend plans, ready for review');
  for (const field of ['backendVerified', 'sandboxPurchaseVerified', 'restoreVerified', 'refundNotificationVerified', 'iphoneQaVerified', 'reviewDemoAccountReady', 'privacyLabelsReviewed', 'physicalIphoneRecordingReady']) if (config[field] !== true) missing.push(field);
  const verifiedAt = Date.parse(config.verifiedAt);
  if (!Number.isFinite(verifiedAt) || verifiedAt > now + 300000 || now - verifiedAt > 30 * 86400000) missing.push('Recent release verification date (within 30 days)');
  if (!/NitroIap \(17\.6\.1\)/.test(lock) || !/NitroModules/.test(lock)) missing.push('Run pod install on macOS and commit the updated IAP/Nitro lockfile');
  if (/RNRazorpay|razorpay-pod|razorpay/i.test(lock)) missing.push('Remove Razorpay from the iOS native pods');
  return missing;
}
if (require.main === module) {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'ios/apple-billing-release.json'), 'utf8'));
  const missing = assess(config, fs.readFileSync(path.join(root, 'ios/Podfile.lock'), 'utf8'));
  if (missing.length) { console.error('iOS submission is not ready. Complete and verify:\n- ' + missing.join('\n- ')); process.exitCode = 1; }
  else console.log('iOS billing submission prerequisites recorded. Apple approval is determined by App Review.');
}
module.exports = { assess };
