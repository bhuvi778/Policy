const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('@babel/core');
function loader(mocks = {}) {
  const cache = new Map();
  const load = file => {
    file = path.resolve(file); if (cache.has(file)) return cache.get(file).exports;
    const module = {exports:{}}; cache.set(file,module);
    const {code}=babel.transformSync(fs.readFileSync(file,'utf8'),{configFile:false,babelrc:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']});
    const requireModule=id=>Object.hasOwn(mocks,id)?mocks[id]:id.startsWith('.')?load(path.resolve(path.dirname(file),id+(path.extname(id)?'':'.js'))):require(id);
    new Function('require','module','exports','setTimeout','clearTimeout',code)(requireModule,module,module.exports,mocks.__setTimeout||setTimeout,mocks.__clearTimeout||clearTimeout);
    return module.exports;
  }; return load;
}
const service=loader()('src/utils/contentFilters.js');
const initial=service.EMPTY_CONTENT_FILTERS;
const fixture=[
  {id:'image',title:'Motor poster',type:'Banner',language:'Hindi',tags:['Special'],categoryId:'agent',subcategoryId:'motor',fileUrl:'https://cdn.test/a.jpg'},
  {id:'reel',title:'Motor video',type:'Reel',language:'HI',tags:['Special'],categoryId:'agent',subcategoryId:'motor',fileUrl:'https://cdn.test/a.mp4'},
  {id:'ai',title:'Motor AI',type:'AI Reels',language:'Hindi',tags:['Ai'],categoryId:'agent',subcategoryId:'motor',fileUrl:'https://cdn.test/b.mp4'},
  {id:'pdf',title:'Health brochure',type:'Brochure',language:'EN',tags:['Health'],fileUrl:'https://cdn.test/a.pdf',thumbnail:'https://cdn.test/a.jpg'},
  {id:'ppt',title:'Agent skills',type:'PPT',language:'English',tags:['Training'],fileUrl:'https://cdn.test/a.pptx'},
  {id:'hindi',title:'बच्चों की शिक्षा',type:'Banner',language:'हिंदी',tags:['शिक्षा']},
];
test('format, language, tag and Unicode search filters intersect without including other media',()=>{
  assert.deepEqual(fixture.filter(item=>service.matchesContentFilters(item,{...initial,format:'reels',language:'hindi',tag:'special',query:'motor'})).map(x=>x.id),['reel']);
  assert.deepEqual(fixture.filter(item=>service.matchesContentFilters(item,{...initial,format:'aiReels'})).map(x=>x.id),['ai']);
  assert.equal(service.getContentFormat(fixture[3]),'pdfs');assert.equal(service.getContentFormat(fixture[4]),'presentations');
  assert.equal(service.matchesContentFilters({title:'Unlabelled'}, {...initial,language:'english'}),false);
  assert.equal(service.matchesContentFilters({language:'Both'}, {...initial,language:'english'}),true);
  assert.equal(service.matchesContentFilters({language:'Both'}, {...initial,language:'hindi'}),true);
  assert.equal(service.matchesContentFilters(fixture[5],{...initial,query:'बच्चों की शिक्षा',language:'hindi',tag:'शिक्षा'}),true);
});
test('raw media metadata overrides preview images and a tag named Ai does not turn a normal reel into an AI reel',()=>{
  assert.equal(service.getContentFormat({type:'image',raw:{type:'AI Reels'},image:'preview.jpg'}),'aiReels');
  assert.equal(service.getContentFormat({...fixture[1],tags:['Ai']}),'reels');
  assert.deepEqual(service.contentTagOptions([{tags:['Ai','ai','Special','policybhandar-seed','POLICYBHANDAR']}]),['Ai','Special']);
});
test('filter requests use website parameters and preserve the explicit nested taxonomy scope',()=>{
  const scope=service.inferMaterialScope(fixture.slice(0,3),{categoryId:'agent',subcategoryId:'general-motor'});
  assert.deepEqual(scope,{categoryId:'agent',subcategoryId:'general-motor'});
  assert.deepEqual(service.materialFilterParams({...initial,format:'pdfs',language:'english',tag:'Plan',query:'Care'},scope),{categoryId:'agent',subcategoryId:'general-motor',type:'PDF,Brochure',language:'English',tag:'Plan',search:'Care'});
  assert.deepEqual(service.inferMaterialScope(fixture.slice(0,3)),{categoryId:'agent',subcategoryId:'motor'});
  assert.equal(service.collectSectionMaterials({a:[fixture[0]],groups:[{data:[fixture[0],fixture[1]]}]}).length,2);
});
const settle=async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setImmediate(resolve));};
function hookHarness({items=fixture.slice(0,3),scope={categoryId:'agent',subcategoryId:'motor'},request,profileRole='',allowGlobal=false,inferScope=true,fetchInitially=true}={}){
  let index=0,slots=[],effects=[],pendingEffects=[],auth={user:{_id:'owner',role:'agent'},token:'fixture-token'};
  const calls=[],normalizedFor=[],timers=new Map();let nextTimer=0;
  const React={
    useState(value){const key=index++;if(!(key in slots))slots[key]=typeof value==='function'?value():value;return[slots[key],next=>{slots[key]=typeof next==='function'?next(slots[key]):next;}];},
    useRef(value){const key=index++;return slots[key]||=( {current:value});},useMemo:fn=>fn(),
    useEffect(fn,deps){const key=index++,previous=effects[key];if(!previous||deps.some((value,i)=>!Object.is(value,previous.deps[i])))pendingEffects.push(()=>{previous?.cleanup?.();effects[key]={deps,cleanup:fn()};});},
  };
  const hook=loader({react:React,'../context/AuthContext':{useAuth:()=>auth},'../services/contentMapper':{getUserProfileRole:user=>user.role,normalizeMaterialsForUser:async(payload,section,user)=>{normalizedFor.push(user);return payload.data||[];}},'../services/api':{
    getMaterialTags:async()=>({data:{data:['Ai','Special','Other page tag']}}),
    getMaterials:async(params,options)=>{calls.push({params,options});return request?request(params):{data:{data:fixture.slice(0,3),pages:1}};},
  },__setTimeout:(fn)=>{const id=++nextTimer;timers.set(id,fn);return id;},__clearTimeout:id=>timers.delete(id)})('src/hooks/useMaterialFilters.js').default;
  let result;
  const render=()=>{index=0;result=hook(items,{scope,scopeKey:'test',profileRole,allowGlobal,inferScope,fetchInitially,baseQuery:'Motor'});const jobs=pendingEffects;pendingEffects=[];jobs.forEach(job=>job());return result;};
  const tick=async()=>{render();const jobs=[...timers.values()];timers.clear();jobs.forEach(fn=>fn());await settle();return render();};
  return {render,tick,calls,normalizedFor,setItems:value=>{items=value;},setAuth:value=>{auth=value;},cleanup:()=>effects.forEach(value=>value?.cleanup?.())};
}
test('filtered collections load later pages with the same filters and do not duplicate overlapping items',async()=>{
  const h=hookHarness({request:async params=>({data:{data:params.page===1?[fixture[1]]:[fixture[1],fixture[2]],pages:2}})});
  h.render().setFilters({...initial,language:'hindi',tag:'special'});let state=await h.tick();
  assert.equal(h.calls[0].params.tag,'special');assert.equal(h.calls[0].params.language,'Hindi');assert.equal(state.hasMore,true);
  state.loadMore();await settle();state=h.render();assert.equal(h.calls[1].params.page,2);assert.equal(state.hasMore,false);
  assert.deepEqual(state.items.map(x=>x.id),['reel']);assert.ok(state.tags.includes('Other page tag'));h.cleanup();
});
test('an empty list reaching its end cannot bypass the initial search debounce',async()=>{
  const h=hookHarness({items:[]});h.render().setFilters({...initial,query:'Motor'});
  h.render().loadMore();await settle();assert.equal(h.calls.length,0);
  await h.tick();assert.equal(h.calls.length,1);h.cleanup();
});
test('an already loaded menu does not make a duplicate unfiltered material request',async()=>{
  const h=hookHarness({fetchInitially:false});await h.tick();assert.equal(h.calls.length,0);
  h.render().setFilters({...initial,tag:'Special'});await h.tick();assert.equal(h.calls.length,1);h.cleanup();
});
test('the selected catalogue role survives filtering for a combined-plan scope',async()=>{
  const h=hookHarness({profileRole:'leader'});await h.tick();assert.equal(h.normalizedFor[0].designation,'leader');assert.equal(h.normalizedFor[0]._id,'owner');h.cleanup();
});
test('a failed remote filter refresh keeps matching data arriving from cache while the request is in flight',async()=>{
  let fail;const h=hookHarness({items:[],request:()=>new Promise((_,reject)=>{fail=reject;})});
  h.render().setFilters({...initial,format:'aiReels'});await h.tick();h.setItems(fixture.slice(0,3));
  assert.deepEqual(h.render().items.map(x=>x.id),['ai']);fail(Error('offline'));await settle();
  const state=h.render();assert.deepEqual(state.items.map(x=>x.id),['ai']);assert.ok(state.error);
  state.retry();await h.tick();assert.equal(h.calls.at(-1).options.cache,false);fail(Error('offline'));await settle();h.cleanup();
});
test('late filter results cannot replace a newer query or another account scope',async()=>{
  const resolve=[];const h=hookHarness({request:()=>new Promise(done=>resolve.push(done))});
  h.render().setFilters({...initial,format:'images'});await h.tick();
  h.render().setFilters({...initial,format:'aiReels'});await h.tick();
  resolve[1]({data:{data:[fixture[2]],pages:1}});await settle();assert.deepEqual(h.render().items.map(x=>x.id),['ai']);
  resolve[0]({data:{data:[fixture[0]],pages:1}});await settle();assert.deepEqual(h.render().items.map(x=>x.id),['ai']);
  h.setAuth({user:{_id:'other',role:'leader'},token:'other-token'});const state=h.render();assert.notEqual(state.items[0]?.id,'image');h.cleanup();
});
test('global search does not infer a narrower category from the first matching cache page',async()=>{
  const h=hookHarness({scope:{},inferScope:false,allowGlobal:true});h.render();await h.tick();assert.equal(h.calls.length,0);
  h.render().setFilters({...initial,format:'reels'});await h.tick();assert.equal(h.calls[0].params.categoryId,undefined);assert.equal(h.calls[0].params.search,'Motor');assert.equal(h.calls[0].params.type,'Reel,Video');
  h.setAuth({user:null,token:null});await h.tick();assert.equal(h.calls.length,1);h.cleanup();
});
test('all modified content screens parse as React Native source',()=>{
  for(const file of ['HomeScreen','ViewAllScreen','MenuSectionScreen','SearchScreen','TrainingScreen'])babel.transformSync(fs.readFileSync(`src/screens/${file}.js`,'utf8'),{configFile:false,babelrc:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']});
});

function screenHarness(file, initialStates={}, extra={}){
  let index=0;const states=[],navigations=[];let filters={...initial};
  const native=new Proxy({Dimensions:{get:()=>({width:360})},Platform:{OS:'android'},StyleSheet:{create:value=>value}},{get:(object,key)=>object[key]||key});
  const react={createElement:(type,props,...children)=>({type,props:{...props,children}}),useRef:value=>({current:value}),useMemo:fn=>fn(),useCallback:fn=>fn,useEffect:()=>{},useState(value){const key=index++;if(!(key in states))states[key]=Object.hasOwn(initialStates,key)?initialStates[key]:typeof value==='function'?value():value;return[states[key],next=>{states[key]=typeof next==='function'?next(states[key]):next;}];}};
  const mockFilters=source=>({filters,setFilters:next=>{filters=typeof next==='function'?next(filters):next;},items:source.filter(item=>service.matchesContentFilters(item,filters)),tags:['Ai','Special'],active:service.hasContentFilters(filters),loading:false,error:'',reset:()=>{filters={...initial};},retry(){},loadMore(){},hasMore:false});
  const mocks={react,'react-native':native,'react-native-gesture-handler':{ScrollView:'GestureScrollView'},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:0})},'react-native-vector-icons/MaterialIcons':'Icon','react-native-vector-icons/Ionicons':'Icon','../theme/colors':{Colors:{}},'../components/ContentFilters':{__esModule:true,default:'ContentFilters'},'../hooks/useMaterialFilters':{__esModule:true,default:mockFilters},'../components/RecipientSheet':'RecipientSheet','../components/ProfileFooterPreview':'Footer','../components/MediaCardPreview':'Preview','../services/downloads':{},'../utils/material':{isMediaCollection:()=>false,isMediaItem:()=>true,isDocumentItem:()=>false},'../context/AuthContext':{useAuth:()=>({user:{}})},'../services/contentMapper':{getUserProfileRole:()=> 'agent',loadMenuSection:async()=>({data:[]})},'../services/appData':{getSubscriptionInfo:()=>({active:false,name:'No plan'})},'../services/api':{},'../services/trainingData':{},'../utils/platform':{SHOW_PLAN_ENTRY_POINTS:true},...extra};
  const screen=loader(mocks)(file).default;
  const render=props=>{index=0;return screen({navigation:{navigate:(...args)=>navigations.push(args),goBack(){}},...props});};
  return{render,navigations};
}
const flatten=(node,result=[])=>{if(!node||typeof node!=='object')return result;result.push(node);(node.props?.children||[]).flat(Infinity).forEach(child=>flatten(child,result));return result;};
test('View All renders filters, combines formats, and still opens a filtered document in the viewer',()=>{
  const h=screenHarness('src/screens/ViewAllScreen.js');const props={route:{params:{title:'Motor materials',data:fixture}}};
  let tree=h.render(props);const bar=flatten(tree).find(node=>node.type==='ContentFilters');bar.props.onChange({...initial,format:'pdfs'});
  tree=h.render(props);const list=flatten(tree).find(node=>node.type==='FlatList');assert.deepEqual(list.props.data.map(x=>x.id),['pdf']);
  list.props.renderItem({item:list.props.data[0]}).props.onPress();assert.equal(h.navigations[0][0],'MediaViewer');assert.equal(h.navigations[0][1].item.id,'pdf');
});
test('menu content and search results use the same AI filter and search hides app tools when content filters are selected',()=>{
  const menu=screenHarness('src/screens/MenuSectionScreen.js',{0:{title:'Motor',data:fixture},1:false});const menuProps={route:{params:{sectionId:'motor',title:'Motor'}}};
  let tree=menu.render(menuProps);flatten(tree).find(node=>node.type==='ContentFilters').props.onChange({...initial,format:'aiReels'});
  assert.deepEqual(flatten(menu.render(menuProps)).find(node=>node.type==='FlatList').props.data.map(x=>x.id),['ai']);
  const search=screenHarness('src/screens/SearchScreen.js',{0:'Motor',1:[...fixture.map(x=>({...x,kind:'material'})),{id:'profile',kind:'app',title:'My Profile'}]});
  tree=search.render();assert.equal(flatten(tree).find(node=>node.type==='FlatList').props.data.length,7);
  flatten(tree).find(node=>node.type==='ContentFilters').props.onChange({...initial,format:'aiReels'});
  assert.deepEqual(flatten(search.render()).find(node=>node.type==='FlatList').props.data.map(x=>x.id),['ai']);
});
test('Training filters live above the results and module search cannot unlock a paid lesson',()=>{
  const h=screenHarness('src/screens/TrainingScreen.js',{0:[{_id:'health',name:'Health Training'},{_id:'leader',name:'Leader Training'}],1:[{_id:'one',title:'Motor tips',categoryId:'health'},{_id:'two',title:'Recruitment tips',categoryId:'leader'}],3:false,4:true});
  let tree=h.render();const search=flatten(tree).find(node=>node.props?.accessibilityLabel==='Search training');assert.ok(search);search.props.onChangeText('Motor');
  tree=h.render();let list=flatten(tree).find(node=>node.type==='FlatList');assert.deepEqual(list.props.data.map(x=>x._id),['health']);
  const card=list.props.renderItem({item:list.props.data[0]});assert.match(JSON.stringify(card),/Locked by current plan/);assert.doesNotMatch(JSON.stringify(card),/Motor tips/);
  flatten(tree).find(node=>node.props?.accessibilityLabel==='Clear training filters').props.onPress();list=flatten(h.render()).find(node=>node.type==='FlatList');assert.equal(list.props.data.length,2);
});
