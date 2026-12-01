const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const babel = require('@babel/core');
function service(submitContact) {
  const module={exports:{}};
  const {code}=babel.transformSync(fs.readFileSync('src/services/nfcRequests.js','utf8'),{configFile:false,babelrc:false,plugins:['@babel/plugin-transform-modules-commonjs']});
  new Function('require','module','exports',code)(()=>({submitContact}),module,module.exports);return module.exports;
}
test('NFC inquiry is successful only after a confirmed saved contact request',async()=>{
  let calls=0;const user={name:'Fixture',mobile:'9876543210'};
  const api=service(async body=>{calls++;assert.equal(body.source,'app-nfc-card-request');assert.equal(body.name,'Fixture');return{data:{success:true,data:{_id:'contact-fixture'}}};});
  assert.equal((await api.requestNfcCard({user,kind:'NFC',details:'Style 1'})).id,'contact-fixture');assert.equal(calls,1);
  await assert.rejects(api.requestNfcCard({user:{},kind:'NFC'}),/My Profile/);assert.equal(calls,1);
  for(const submit of [async()=>({data:{success:false}}),async()=>{throw Error('offline');}])await assert.rejects(service(submit).requestNfcCard({user,kind:'NFC'}));
});
test('Google review link uses the provided Place ID and rejects fake examples and arbitrary URLs',()=>{
  const api=service(()=>assert.fail());assert.equal(api.googleReviewUrl('ChIJ_fixture_123'),'https://search.google.com/local/writereview?placeid=ChIJ_fixture_123');
  for(const id of ['','ChIJ...','https://attacker.test','javascript:alert(1)'])assert.throws(()=>api.googleReviewUrl(id));
});
