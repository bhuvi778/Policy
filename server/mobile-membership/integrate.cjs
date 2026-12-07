// Default is an anchor-checked dry run against a reviewed API checkout.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !fs.existsSync(path.join(root, 'models/User.js'))) throw Error('Pass backend directory containing models/User.js.');
const changes = new Map();
const read = name => changes.get(name) || fs.readFileSync(path.join(root, name), 'utf8').replace(/\r\n/g, '\n');
function replace(name, needle, value) {
  const source = read(name), matches = typeof needle === 'string' ? source.split(needle).length - 1 : [...source.matchAll(new RegExp(needle.source, 'g'))].length;
  if (matches !== 1) throw Error(`Expected one anchor in ${name}; found ${matches}. No files changed.`);
  changes.set(name, source.replace(needle, value));
}
const upgrading = read('models/User.js').includes("require('../mobile-membership/user-schema.cjs')");
if (!upgrading) {
replace('models/User.js', "module.exports = mongoose.model('User', UserSchema);", "require('../mobile-membership/user-schema.cjs')(UserSchema, mongoose);\nmodule.exports = mongoose.model('User', UserSchema);");
replace('controllers/authController.js', /await user.save\(\);\n\s*res.status\(200\).json\(\{\n\s*success: true,\n\s*message: 'Profile completed successfully',[\s\S]*?\n\s*\}\);/, "await user.save();\n    await require('../mobile-membership/runtime.cjs').get().profileCompleted(req.user.id, req.body);\n    const current = await User.findById(req.user.id).populate('activePlan');\n    sendTokenResponse(current, 200, res);");
replace('controllers/authController.js', "const existingUser = await User.findById(req.user.id).populate('activePlan');", "await require('../mobile-membership/runtime.cjs').get().profileCompleted(req.user.id, req.body, { markComplete: false });\n    const existingUser = await User.findById(req.user.id).populate('activePlan');");
}
if (!read('controllers/paymentController.js').includes('assertCanBuyOnce')) {
  const remembered = read('controllers/paymentController.js').includes('.rememberOrder(');
  replace('controllers/paymentController.js', 'const order = await razorpay.orders.create(options);', "await require('../mobile-membership/runtime.cjs').getSubscriptions().assertCanBuyOnce(req.user.id);\n    const order = await razorpay.orders.create(options);" + (remembered ? '' : "\n    await require('../mobile-membership/runtime.cjs').get().rememberOrder({ order, userId: req.user.id, planId, selectedCategories: req.body.selectedCategories, selectedAddons: selectedAddons || [], subtotal, discountAmount, couponCode });"));
}
replace('controllers/paymentController.js', /exports.verifyPayment = async \(req, res\) => \{[\s\S]*?\n\};/, "exports.verifyPayment = async (req, res) => {\n  try { res.status(200).json(await require('../mobile-membership/runtime.cjs').get().verifyAndActivate(req.user.id, req.body)); }\n  catch (error) { res.status(error.status || 503).json({ success: false, error: error.status ? error.message : 'Payment confirmation needs a retry. Check status before paying again.' }); }\n};");
if (!read('controllers/paymentController.js').includes('.reserveTrial(')) {
replace('controllers/paymentController.js', /if \(addonsTotal > 0\) \{[\s\S]*?(?=    \/\/ Create Razorpay Subscription with 15-day trial)/, "const rzpPlan = await razorpay.plans.create({ period, interval, item: { name: plan.name + ' Autopay', amount: Math.round(finalPrice * 1.18) * 100, currency: 'INR', description: 'Authorised recurring membership amount including selected addons and discount' } });\n    finalRzpPlanId = rzpPlan.id;\n\n");
replace('controllers/paymentController.js', 'const startAt = Math.floor((Date.now() + 15 * 24 * 60 * 60 * 1000) / 1000);', "const startAt = await require('../mobile-membership/runtime.cjs').getSubscriptions().reserveTrial(req.user.id);");
replace('controllers/paymentController.js', 'const subscription = await razorpay.subscriptions.create(subscriptionOptions);', "const subscription = await razorpay.subscriptions.create(subscriptionOptions);\n    await require('../mobile-membership/runtime.cjs').getSubscriptions().remember({ subscription, userId: req.user.id, planId, selectedCategories: req.body.selectedCategories, selectedAddons: selectedAddons || [], subtotal, discountAmount, couponCode });");
replace('controllers/paymentController.js', "console.error('Error creating subscription:', err);", "await require('../mobile-membership/runtime.cjs').getSubscriptions().releaseRejectedTrial(req.user.id, err);\n    console.error('Error creating subscription:', err);");
}
replace('controllers/paymentController.js', /exports.verifySubscription = async \(req, res\) => \{[\s\S]*?\n\};/, "exports.verifySubscription = async (req, res) => {\n  try { res.status(200).json(await require('../mobile-membership/runtime.cjs').getSubscriptions().verify(req.user.id, req.body)); }\n  catch (error) { res.status(error.status || 503).json({ success: false, error: error.status ? error.message : 'Subscription confirmation is pending. Check status before authorising again.' }); }\n};");
if (!read('controllers/materialController.js').includes('.assertMaterialAccess(')) {
replace('controllers/materialController.js', /\s*\/\/ If user is an Agent, enforce plan rules[\s\S]*?\n\s*console.log\('Download req.body:', req.body\);/, "\n    await require('../mobile-membership/runtime.cjs').get().assertMaterialAccess(req.user.id, material);\n");
const material = read('controllers/materialController.js'), start = material.indexOf('exports.downloadMaterial ='), next = material.indexOf('\nexports.', start + 1);
const body = material.slice(start, next < 0 ? material.length : next), fixed = body.replace('res.status(500).json({', 'res.status(err.status || 500).json({');
if (fixed === body) throw Error('Download error handler changed upstream. No files changed.');
changes.set('controllers/materialController.js', material.slice(0, start) + fixed + (next < 0 ? '' : material.slice(next)));
}
if (!read('server.js').includes('.startWorker()')) replace('server.js', '// Mount routers', "require('./mobile-membership/runtime.cjs').startWorker();\n\n// Mount routers");
if (!read('server.js').includes("require('./mobile-membership/runtime.cjs').router()")) replace('server.js', '// Body parser', "// Raw webhook verification must precede the global JSON parser.\napp.use('/api/payments', require('./mobile-membership/runtime.cjs').router());\n\n// Body parser");
if (process.argv.includes('--apply')) {
  const target = path.join(root, 'mobile-membership');
  if (fs.existsSync(target) && !upgrading) throw Error('An unrelated target mobile-membership directory already exists. No files changed.');
  fs.mkdirSync(target, { recursive: true });
  for (const name of ['index.cjs', 'user-schema.cjs', 'invoice.cjs', 'runtime.cjs', 'router.cjs', 'subscriptions.cjs', 'package.json', 'package-lock.json', 'config.example.json', 'README.md']) fs.copyFileSync(path.join(__dirname, name), path.join(target, name));
  fs.cpSync(path.join(__dirname, 'fonts'), path.join(target, 'fonts'), { recursive: true });
  for (const [name, text] of changes) fs.writeFileSync(path.join(root, name), text);
}
console.log(`${process.argv.includes('--apply') ? 'Applied' : 'Validated'} integration in ${changes.size} backend files. No website/Admin Panel UI files changed.`);
