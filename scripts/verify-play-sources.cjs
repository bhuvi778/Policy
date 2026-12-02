const fs = require('node:fs');
const path = require('node:path');
const map = JSON.parse(fs.readFileSync('android/app/build/intermediates/sourcemaps/react/release/index.android.bundle.packager.map','utf8'));
const files = [
  'App.js', 'src/utils/distribution.js',
  'src/screens/SubscriptionPlansScreen.js','src/screens/PaymentWebViewScreen.js','src/screens/LoginScreen.js',
  'src/components/DrawerSidebar.js','src/screens/SearchScreen.js','src/screens/MyProfileScreen.js',
  'src/screens/SmartCardStyleScreen.js','src/screens/GoogleNFCReviewScreen.js',
  'src/screens/TrainingScreen.js','src/services/downloadQuota.js','src/utils/subscriptionInfo.js',
  'src/utils/extractUserData.js','src/context/AuthContext.js','src/services/api.js',
  'src/services/contentMapper.js','src/services/contentCacheStorage.js',
  'src/services/paymentCheckout.js','src/services/paymentRecovery.js',
  'src/screens/RegisterScreen.js','src/screens/MediaViewerScreen.js',
  'src/components/RecipientSheet.js','src/components/PersonalWatermarkControls.js','src/components/PersonalWatermarkPreview.js',
  'src/components/NativeVideoPlayer.js','src/utils/personalWatermark.js','src/utils/trialInfo.js',
  'src/services/trialExpiry.js','src/hooks/useTrialExpiry.js','src/services/downloads.js','src/utils/material.js',
];
const normalize = value => value.replaceAll('\r\n','\n');
const walk = directory => fs.readdirSync(directory, {withFileTypes:true}).flatMap(entry => entry.isDirectory() ? walk(path.join(directory,entry.name)) : [path.join(directory,entry.name).replaceAll('\\','/')]);
const bundledAppFiles = ['App.js','index.js',...walk('src').filter(file=>file.endsWith('.js'))]
  .filter(file=>map.sources.some(source=>source.replaceAll('\\','/').endsWith(file)));
const checks = [...new Set([...files,...bundledAppFiles])].map(file => {
  const index = map.sources.findIndex(source => source.replaceAll('\\','/').endsWith(file));
  return { file, matches: index >= 0 && normalize(map.sourcesContent[index]) === normalize(fs.readFileSync(file,'utf8')) };
});
const output = process.argv[2] || 'outputs/playstore-v53/source-verification.json';
fs.mkdirSync(path.dirname(output), {recursive:true});
fs.writeFileSync(output, JSON.stringify(checks,null,2)+'\n');
console.log(JSON.stringify(checks));
if(checks.some(check => !check.matches)) process.exitCode = 1;
