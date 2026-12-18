import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
test('-copy sends copyWithZone: and -mutableCopy sends mutableCopyWithZone:',async t=>{
 const calls=[];
 const x=await fixture(t,(pc,args)=>{calls.push([pc,args[1],args[2]]);return 0x77;});
 const cls=x.instance('Copier',[['copyWithZone:',0x6001],['mutableCopyWithZone:',0x6011]]);x.install({'__objc_classlist':[cls]});
 const object=await x.send(cls,'new');
 assert.equal(await x.send(object,'copy'),0x77);assert.equal(await x.send(object,'mutableCopy'),0x77);
 assert.deepEqual(calls.map(c=>[c[0],c[1],c[2]]),[[0x6001,x.sel('copyWithZone:'),0],[0x6011,x.sel('mutableCopyWithZone:'),0]]);
 assert.equal(await x.send(cls,'copy'),cls);assert.equal(await x.send(cls,'copyWithZone:',0),cls);assert.equal(await x.send(cls,'mutableCopyWithZone:',0),cls);
});
test('an unresolved miss calls +resolveInstanceMethod: once and then reports the missing method',async t=>{
 const calls=[];
 const x=await fixture(t,(pc,args)=>{calls.push([pc,args[2]]);return 0;});
 const cls=x.instance('Resolver',[],[['resolveInstanceMethod:',0x6111]]);x.install({'__objc_classlist':[cls]});
 const object=await x.send(cls,'new');
 await assert.rejects(()=>x.send(object,'missing'),/Unimplemented Objective-C method/);
 assert.deepEqual(calls,[[0x6111,x.sel('missing')]]);
});
test('+resolveInstanceMethod: can install the method it is asked for',async t=>{
 let added=false;
 const x=await fixture(t,async(pc,args)=>{
  if(pc===0x6211){added=true;x.f('_class_addMethod',args[0],args[2],0x6201,x.heap.string('i@:'));return 1;}
  return 9;
 });
 const cls=x.instance('LazyMethods',[],[['resolveInstanceMethod:',0x6211]]);x.install({'__objc_classlist':[cls]});
 const object=await x.send(cls,'new');
 assert.deepEqual(await x.send(object,'later'),{jump:0x6201});assert.equal(added,true);
 assert.equal(await x.send(object,'respondsToSelector:',x.sel('later')),1);
 assert.equal(await x.send(cls,'instancesRespondToSelector:',x.sel('later')),1);
});
test('forwardingTargetForSelector: still works and NSObject defaults are inert',async t=>{
 const x=await fixture(t);
 const object=await x.send(x.cls('NSObject'),'new');
 assert.equal(await x.send(object,'forwardingTargetForSelector:',x.sel('anything')),0);
 assert.equal(await x.send(object,'isProxy'),0);
 const proxy=await x.send(x.cls('NSProxy'),'alloc');assert.equal(await x.send(proxy,'isProxy'),1);
 assert.equal(await x.send(x.cls('NSObject'),'instancesRespondToSelector:',x.sel('description')),1);
 assert.equal(await x.send(x.cls('NSObject'),'instancesRespondToSelector:',x.sel('nothingHere:')),0);
 const description=await x.send(object,'description'),debug=await x.send(object,'debugDescription');
 assert.equal(await x.send(debug,'isEqualToString:',description),1);assert.ok(await x.send(object,'zone'));
});
test('class versions default to 0 for classes and 7 for metaclasses',async t=>{
 const x=await fixture(t),cls=x.cls('NSObject');
 assert.equal(await x.send(cls,'version'),0);
 await x.send(cls,'setVersion:',5);assert.equal(await x.send(cls,'version'),5);
 assert.equal(x.f('_class_getVersion',cls),5);x.f('_class_setVersion',cls,2);assert.equal(await x.send(cls,'version'),2);
 assert.equal(x.f('_class_getVersion',x.read(cls)),7);
});
