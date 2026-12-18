import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
test('weak slots zero when the referent deallocates and load retains while alive',async t=>{
 const x=await fixture(t),a=x.heap.zero(4),b=x.heap.zero(4),object=await x.send(x.cls('NSObject'),'new');
 assert.equal(x.f('_objc_initWeak',a,object),object);assert.equal(x.f('_objc_storeWeak',b,object),object);
 const loaded=x.f('_objc_loadWeakRetained',a);assert.equal(loaded,object);assert.equal(await x.send(object,'retainCount'),2);
 await x.send(object,'release');assert.equal(x.read(a),object);
 await x.send(object,'release');
 assert.equal(x.read(a),0);assert.equal(x.read(b),0);assert.equal(x.f('_objc_loadWeak',a),0);
});
test('storing, copying, moving and destroying weak slots keep the table consistent',async t=>{
 const x=await fixture(t),a=x.heap.zero(4),b=x.heap.zero(4),c=x.heap.zero(4);
 const first=await x.send(x.cls('NSObject'),'new'),second=await x.send(x.cls('NSObject'),'new');
 x.f('_objc_storeWeak',a,first);x.f('_objc_storeWeak',a,second);
 await x.send(first,'release');assert.equal(x.read(a),second);
 x.f('_objc_copyWeak',b,a);assert.equal(x.read(b),second);
 x.f('_objc_moveWeak',c,b);assert.equal(x.read(c),second);assert.equal(x.read(b),0);
 x.f('_objc_destroyWeak',c);
 await x.send(second,'release');assert.equal(x.read(a),0);assert.equal(x.read(c),second);
});
test('storeStrong retains the new value and releases the old one',async t=>{
 const x=await fixture(t),slot=x.heap.zero(4),old=await x.send(x.cls('NSObject'),'new'),next=await x.send(x.cls('NSObject'),'new');
 x.write(slot,old);await x.f('_objc_storeStrong',slot,next);
 assert.equal(x.heap.live.has(old),false);assert.equal(x.read(slot),next);assert.equal(await x.send(next,'retainCount'),2);
 await x.f('_objc_storeStrong',slot,0);assert.equal(x.read(slot),0);assert.equal(await x.send(next,'retainCount'),1);
 await x.send(next,'release');
});
test('retainAutorelease returns its argument with an extra retain owned by the pool',async t=>{
 const x=await fixture(t),pool=x.f('_objc_autoreleasePoolPush'),object=await x.send(x.cls('NSObject'),'new');
 assert.equal(x.f('_objc_retainAutorelease',object),object);assert.equal(await x.send(object,'retainCount'),2);
 await x.f('_objc_autoreleasePoolPop',pool);assert.equal(await x.send(object,'retainCount'),1);
 await x.send(object,'release');
});
