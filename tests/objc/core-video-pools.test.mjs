import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {mediaFixture} from './media-fixture.mjs';

const BGRA=0x42475241, FLUSH_ALL=1;
const dictionary=async(x,entries)=>{const d=await x.send(x.cls('NSMutableDictionary'),'dictionary'); for(const [key,value] of Object.entries(entries)) await x.send(d,'setObject:forKey:',await x.number(value),x.constant('kCVPixelBuffer'+key)); return d;};
const image={WidthKey:8,HeightKey:4,PixelFormatTypeKey:BGRA};
const base=(x,buffer)=>x.f('_CVPixelBufferGetBaseAddress',buffer);

test('a pool hands the memory of released buffers out again',async t=>{
  const x=await mediaFixture(t), pool=await x.create('_CVPixelBufferPoolCreate',0,await dictionary(x,{PoolMinimumBufferCountKey:2}),await dictionary(x,image));
  assert.equal(x.f('_CFGetTypeID',pool),x.f('_CVPixelBufferPoolGetTypeID'));
  const take=()=>x.create('_CVPixelBufferPoolCreatePixelBuffer',0,pool), one=await take(), two=await take(), memory=base(x,one);
  assert.notEqual(memory,base(x,two)); assert.equal(x.f('_CVPixelBufferGetWidth',one),8);
  await x.f('_CVBufferSetAttachment',one,await x.str('Key'),await x.str('value'),1);
  await x.f('_CVPixelBufferRelease',one); assert.ok(x.heap.live.has(memory));
  const again=await take(); assert.equal(base(x,again),memory); assert.equal(x.f('_CVBufferGetAttachment',again,await x.str('Key'),0),0);
  await x.release(again); await x.f('_CVPixelBufferPoolFlush',pool,0); assert.ok(x.heap.live.has(memory),'not aged out yet');
  await x.f('_CVPixelBufferPoolFlush',pool,FLUSH_ALL); assert.ok(!x.heap.live.has(memory));
  const last=base(x,two); await x.f('_CVPixelBufferPoolRelease',pool); assert.ok(x.heap.live.has(last)); await x.release(two); assert.ok(!x.heap.live.has(last));
});

test('unused buffers age out, except for the minimum count',async t=>{
  let now=0; const real=performance.now; performance.now=()=>now; t.onTestFinished(()=>{performance.now=real;});
  const x=await mediaFixture(t), pool=await x.create('_CVPixelBufferPoolCreate',0,await dictionary(x,{PoolMinimumBufferCountKey:1,PoolMaximumBufferAgeKey:3}),await dictionary(x,image));
  const buffers=[]; for(let i=0;i<3;i++) buffers.push(await x.create('_CVPixelBufferPoolCreatePixelBuffer',0,pool));
  const memory=buffers.map(buffer=>base(x,buffer)); for(const buffer of buffers) await x.release(buffer);
  const alive=()=>memory.filter(at=>x.heap.live.has(at)).length;
  now=2000; await x.f('_CVPixelBufferPoolFlush',pool,0); assert.equal(alive(),3);
  now=3000; await x.f('_CVPixelBufferPoolFlush',pool,0); assert.equal(alive(),1);
});

test('the allocation threshold refuses new buffers and announces a free one',async t=>{
  const x=await mediaFixture(t), pool=await x.create('_CVPixelBufferPoolCreate',0,0,await dictionary(x,image)), aux=await dictionary(x,{PoolAllocationThresholdKey:1});
  const take=()=>x.create('_CVPixelBufferPoolCreatePixelBufferWithAuxAttributes',0,pool,aux), posted=[];
  const center=await x.send(x.cls('NSNotificationCenter'),'defaultCenter'), seen=x.callback((c,observer,name,object)=>{posted.push([observer,object]); return 0;});
  await x.f('_CFNotificationCenterAddObserver',center,5,seen,x.constant('kCVPixelBufferPoolFreeBufferNotification'),pool,4);
  const one=await take(); assert.ok(one>0); assert.equal(await take(),-6689); assert.equal(posted.length,0);
  await x.release(one); assert.deepEqual(posted,[[5,pool]]); assert.ok(await take()>0,'a free buffer is recycled');
});

test('a pool needs a size and a known format',async t=>{
  const x=await mediaFixture(t), make=async entries=>x.create('_CVPixelBufferPoolCreate',0,0,await dictionary(x,entries));
  assert.equal(await make({WidthKey:4,PixelFormatTypeKey:BGRA}),-6682); assert.equal(await make({...image,PixelFormatTypeKey:1234}),-6680);
  const pool=await make(image); assert.equal(x.f('_CVPixelBufferPoolGetAttributes',pool),0);
  assert.equal(await x.send(x.f('_CVPixelBufferPoolGetPixelBufferAttributes',pool),'count'),3);
});
