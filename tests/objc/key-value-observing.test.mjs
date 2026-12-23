import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {readString} from '../../src/runtime/memory/guest-memory.ts';

const GETTER=0x7001,SETTER=0x7002,OBSERVER=0x7101,OWNER_GETTER=0x7201,OWNER_SETTER=0x7202;
async function setup(t,options){
 const state={name:0,model:0,seen:[]};
 let x;
 const text=async p=>readString(x.cpu,await x.send(p,'UTF8String'));
 const str=s=>x.send(x.cls('NSString'),'stringWithUTF8String:',x.heap.string(s));
 const same=async(p,s)=>p?x.send(p,'isEqualToString:',await str(s)):0;
 x=await fixture(t,async(pc,args)=>{
  if(pc===GETTER)return state.name;
  if(pc===SETTER){state.name=args[2];await state.waiting?.();return 0;}
  if(pc===OWNER_GETTER)return state.model;
  if(pc===OWNER_SETTER){state.model=args[2];return 0;}
  if(pc===OBSERVER){
   const [,,path,object,change,context]=args,get=async k=>x.send(change,'objectForKey:',await str(k));
   state.seen.push({path:await text(path),object,context,kind:await x.send(await get('kind'),'intValue'),
    prior:await get('notificationIsPrior'),newValue:await get('new'),oldValue:await get('old')});
  }
  return 0;
 },new Map(),options);
 const model=x.instance('Model',[['name',GETTER,'@8@0:4'],['setName:',SETTER,'v12@0:4@8']]);
 const owner=x.instance('Owner',[['model',OWNER_GETTER,'@8@0:4'],['setModel:',OWNER_SETTER,'v12@0:4@8']]);
 const watcher=x.instance('Watcher',[['observeValueForKeyPath:ofObject:change:context:',OBSERVER]]);
 x.install({'__objc_classlist':[model,owner,watcher]});
 const make=cls=>x.send(cls,'new');
 return {x,state,text,str,same,model,owner,watcher,make};
}
const NEW_OLD=3,PRIOR=8,INITIAL=4;
test('an observed setter notifies with the old and new values and the registered context',async t=>{
 const k=await setup(t),{x,state,str,same}=k;
 const object=await k.make(k.model),watcher=await k.make(k.watcher),first=await str('first'),second=await str('second');
 state.name=first;
 await x.send(object,'addObserver:forKeyPath:options:context:',watcher,await str('name'),NEW_OLD,0x1234);
 await x.send(object,'setName:',second);
 assert.equal(state.seen.length,1);const [seen]=state.seen;
 assert.equal(seen.path,'name');assert.equal(seen.object,object);assert.equal(seen.context,0x1234);assert.equal(seen.kind,1);
 assert.equal(await same(seen.newValue,'second'),1);assert.equal(await same(seen.oldValue,'first'),1);assert.equal(seen.prior,0);
 assert.equal(await x.send(object,'class'),k.model);
 await x.send(object,'removeObserver:forKeyPath:',watcher,await str('name'));
 await x.send(object,'setName:',first);assert.equal(state.seen.length,1);
});
test('Initial delivers the current value at registration and Prior notifies before the change',async t=>{
 const k=await setup(t),{x,state,str,same}=k;
 const object=await k.make(k.model),watcher=await k.make(k.watcher);
 state.name=await str('a');
 await x.send(object,'addObserver:forKeyPath:options:context:',watcher,await str('name'),INITIAL|1,0);
 assert.equal(state.seen.length,1);assert.equal(await same(state.seen[0].newValue,'a'),1);
 state.seen.length=0;
 await x.send(object,'removeObserver:forKeyPath:context:',watcher,await str('name'),0);
 await x.send(object,'addObserver:forKeyPath:options:context:',watcher,await str('name'),PRIOR|NEW_OLD,0);
 await x.send(object,'setName:',await str('b'));
 assert.equal(state.seen.length,2);assert.ok(state.seen[0].prior);assert.equal(state.seen[1].prior,0);
 assert.equal(await same(state.seen[1].newValue,'b'),1);assert.equal(await same(state.seen[1].oldValue,'a'),1);
});
test('manual will/didChangeValueForKey: notify without a setter call',async t=>{
 const k=await setup(t),{x,state,str,same}=k;
 const object=await k.make(k.model),watcher=await k.make(k.watcher),key=await str('name');
 state.name=await str('x');
 await x.send(object,'addObserver:forKeyPath:options:context:',watcher,key,NEW_OLD,7);
 await x.send(object,'willChangeValueForKey:',key);state.name=await str('y');await x.send(object,'didChangeValueForKey:',key);
 assert.equal(state.seen.length,1);assert.equal(await same(state.seen[0].oldValue,'x'),1);assert.equal(await same(state.seen[0].newValue,'y'),1);
});
test('a dotted key path follows replaced intermediate objects',async t=>{
 const k=await setup(t),{x,state,str,same}=k;
 const owner=await k.make(k.owner),watcher=await k.make(k.watcher),first=await k.make(k.model);
 await x.send(first,'setName:',await str('one'));
 state.name=0;state.model=first;
 await x.send(owner,'addObserver:forKeyPath:options:context:',watcher,await str('model.name'),NEW_OLD,0);
 state.name=await str('p');await x.send(first,'setName:',await str('q'));
 assert.equal(state.seen.length,1);assert.equal(state.seen[0].path,'model.name');assert.equal(state.seen[0].object,owner);
 assert.equal(await same(state.seen[0].newValue,'q'),1);
 const second=await k.make(k.model);state.name=await str('r');
 await x.send(owner,'setModel:',second);
 assert.equal(state.seen.length,2);assert.equal(await same(state.seen[1].newValue,'r'),1);
 await x.send(first,'setName:',await str('ignored'));assert.equal(state.seen.length,2);
 await x.send(second,'setName:',await str('s'));assert.equal(state.seen.length,3);
});
test('removing an observer that is not registered raises NSRangeException',async t=>{
 const k=await setup(t),{x,str}=k;
 const object=await k.make(k.model),watcher=await k.make(k.watcher);
 const name=await str('name');
 await assert.rejects(()=>x.send(object,'removeObserver:forKeyPath:',watcher,name),/NSRangeException.*not registered as an observer/s);
});
test('collections refuse observers and the default observe method raises',async t=>{
 const k=await setup(t),{x,str}=k;
 const array=await x.send(x.cls('NSArray'),'array'),watcher=await k.make(k.watcher);
 const key=await str('a');
 await assert.rejects(()=>x.send(array,'addObserver:forKeyPath:options:context:',watcher,key,0,0),/NSInvalidArgumentException.*addObserver:forKeyPath:options:context:\] is not supported. Key path: a/s);
 const plain=await x.send(x.cls('NSObject'),'new');
 await assert.rejects(()=>x.send(plain,'observeValueForKeyPath:ofObject:change:context:',key,plain,0,0),/NSInternalInconsistencyException.*not handled/s);
});
test('key-value coding raises for undefined keys and bulk-reads and writes values',async t=>{
 const k=await setup(t),{x,state,str,same}=k;
 const object=await k.make(k.model);state.name=await str('v');
 const missing=await str('missing');
 await assert.rejects(()=>x.send(object,'valueForKey:',missing),/NSUnknownKeyException.*valueForUndefinedKey:\].*key missing/s);
 const values=await x.send(object,'dictionaryWithValuesForKeys:',await x.send(x.cls('NSArray'),'arrayWithObject:',await str('name')));
 assert.equal(await same(await x.send(values,'objectForKey:',await str('name')),'v'),1);
 const incoming=await x.send(x.cls('NSDictionary'),'dictionaryWithObject:forKey:',await str('w'),await str('name'));
 await x.send(object,'setValuesForKeysWithDictionary:',incoming);
 assert.equal(await same(state.name,'w'),1);
 assert.equal(await x.send(object,'validateValue:forKey:error:',0,await str('name'),0),1);
});
test('indexed and set mutations deliver their kind, indexes and only the changed objects',async t=>{
 const k=await setup(t),{x,state,str}=k;
 const object=await k.make(k.model),watcher=await k.make(k.watcher),key=await str('name');
 const [a,b,c]=[await str('a'),await str('b'),await str('c')];
 state.name=await x.send(x.cls('NSMutableArray'),'arrayWithObjects:',a,b,0);
 await x.send(object,'addObserver:forKeyPath:options:context:',watcher,key,NEW_OLD,0);
 const at=await x.send(x.cls('NSIndexSet'),'indexSetWithIndex:',1);
 await x.send(object,'willChange:valuesAtIndexes:forKey:',2,at,key);
 await x.send(state.name,'insertObject:atIndex:',c,1);
 await x.send(object,'didChange:valuesAtIndexes:forKey:',2,at,key);
 let [seen]=state.seen;
 assert.equal(seen.kind,2);assert.equal(seen.oldValue,0);
 assert.equal(await x.send(seen.newValue,'count'),1);assert.equal(await x.send(await x.send(seen.newValue,'firstObject'),'isEqualToString:',c),1);
 state.seen.length=0;
 await x.send(object,'willChange:valuesAtIndexes:forKey:',3,at,key);
 await x.send(state.name,'removeObjectAtIndex:',1);
 await x.send(object,'didChange:valuesAtIndexes:forKey:',3,at,key);
 [seen]=state.seen;
 assert.equal(seen.kind,3);assert.equal(seen.newValue,0);assert.equal(await x.send(seen.oldValue,'count'),1);
 state.seen.length=0;
 state.name=await x.send(x.cls('NSMutableSet'),'setWithObjects:',a,b,0);
 const added=await x.send(x.cls('NSSet'),'setWithObjects:',b,c,0);
 await x.send(object,'willChangeValueForKey:withSetMutation:usingObjects:',key,1,added);
 await x.send(state.name,'unionSet:',added);
 await x.send(object,'didChangeValueForKey:withSetMutation:usingObjects:',key,1,added);
 [seen]=state.seen;
 assert.equal(seen.kind,2);assert.equal(await x.send(seen.newValue,'count'),1);
 assert.equal(await x.send(seen.newValue,'containsObject:',c),1);
});
test('deprecated key-value names and coder hooks forward to their replacements',async t=>{
 const k=await setup(t),{x,state,str,same}=k;
 const object=await k.make(k.model),key=await str('name');
 await x.send(object,'takeValue:forKey:',await str('v'),key);
 assert.equal(await same(state.name,'v'),1);
 assert.equal(await same(await x.send(object,'storedValueForKey:',key),'v'),1);
 assert.equal(await x.send(object,'classForKeyedArchiver'),k.model);
 assert.equal(await x.send(object,'replacementObjectForKeyedArchiver:',0),object);
 assert.equal(await x.send(object,'awakeAfterUsingCoder:',0),object);
 assert.equal(await x.send(k.model,'accessInstanceVariablesDirectly'),1);
 assert.equal(await x.send(await x.send(k.model,'keyPathsForValuesAffectingValueForKey:',key),'count'),0);
});
test('setters that overlap on two threads notify with the old value each replaced',async t=>{
 const thread={id:1},k=await setup(t,{threads:{funcs:{_pthread_self:()=>thread.id}}}),{x,state,str,text}=k,ends=[];
 const object=await k.make(k.model),watcher=await k.make(k.watcher),olds=[];
 state.name=await str('a');
 await x.send(object,'addObserver:forKeyPath:options:context:',watcher,await str('name'),NEW_OLD,0);
 state.waiting=()=>new Promise(end=>ends.push(end));
 const set=async(id,value)=>{const count=ends.length,name=await str(value);thread.id=id;const setting=x.send(object,'setName:',name);while(ends.length===count)await new Promise(resolve=>setImmediate(resolve));return ()=>{thread.id=id;ends[count]();return setting;};};
 const first=await set(2,'b'),second=await set(3,'c');
 for(const end of [first,second]){await end();olds.push(await text(state.seen.at(-1).oldValue));}
 assert.deepEqual(olds,['a','b']);
});
