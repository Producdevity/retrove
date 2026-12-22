import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {mediaFixture} from './media-fixture.mjs';

const code=text=>[...text].reduce((value,c)=>value*256+c.charCodeAt(0),0), SIGNED_PACKED=12, PLANAR=32, VALID=1, ALIGNED=1;
const describe=(x,{id='lpcm',flags=SIGNED_PACKED,packetBytes=4,packetFrames=1,frameBytes=4,channels=2,bits=16})=>{
  const bytes=new Uint8Array(40), v=new DataView(bytes.buffer); v.setFloat64(0,8000,true);
  [code(id),flags,packetBytes,packetFrames,frameBytes,channels,bits].forEach((n,i)=>v.setUint32(8+i*4,n,true));
  return x.create('_CMAudioFormatDescriptionCreate',0,x.bytes(...bytes),0,0,0,0,0);
};
const planar={flags:SIGNED_PACKED|PLANAR,packetBytes:2,frameBytes:2};
const start=[3,0,1,VALID,0,0];
const block=async(x,pieces)=>{const whole=await x.create('_CMBlockBufferCreateEmpty',0,0,0); for(const bytes of pieces) assert.equal(await x.f('_CMBlockBufferAppendMemoryBlock',whole,x.bytes(...bytes),bytes.length,x.constant('kCFAllocatorNull'),0,0,bytes.length,0),0); return whole;};
const samples=async(x,format,data,count,packets=0)=>x.create('_CMAudioSampleBufferCreateWithPacketDescriptions',0,data,1,0,0,await describe(x,format),count,...start,packets);
const list=(x,...buffers)=>x.words(buffers.length,...buffers.flat());
const seconds=(x,buffer,name)=>{const out=x.heap.zero(24); return Promise.resolve(x.f('_CMSampleBufferGet'+name,out,buffer)).then(()=>{const [value,,scale]=x.readWords(out,3); return value/scale;});};

test('interleaved audio is handed out without a copy when it is contiguous',async t=>{
  const x=await mediaFixture(t), data=await block(x,[[1,0,2,0,3,0,4,0]]), buffer=await samples(x,{},data,2), needed=x.words(0), out=x.heap.zero(16), owner=x.words(0);
  assert.equal(await seconds(x,buffer,'Duration'),2/8000); assert.equal(x.f('_CMSampleBufferGetSampleSize',buffer,0),4);
  const call=(...args)=>x.status('_CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer',buffer,...args);
  assert.equal(await call(needed,0,0,0,0,0,0),0); assert.equal(x.read(needed),16); assert.equal(await call(0,out,8,0,0,0,owner),-12737);
  assert.equal(await call(0,out,16,0,0,0,owner),0); const [count,channels,size,at]=x.readWords(out,4); assert.deepEqual([count,channels,size],[1,2,8]);
  const pointer=x.words(0); x.f('_CMBlockBufferGetDataPointer',data,0,0,0,pointer); assert.equal(at,x.read(pointer)); assert.equal(x.read(owner),data);
});

test('scattered or planar audio is gathered into one aligned buffer per channel',async t=>{
  const x=await mediaFixture(t), scattered=await samples(x,{},await block(x,[[1,0,2,0],[3,0,4,0]]),2), out=x.heap.zero(28), owner=x.words(0);
  const lists=async buffer=>{assert.equal(await x.status('_CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer',buffer,0,out,28,0,0,ALIGNED,owner),0); return Array.from({length:x.read(out)},(_,i)=>x.readWords(out+4+i*12,3)).map(([channels,size,at])=>{assert.equal(at%16,0); return [channels,...x.get(at,size)];});};
  assert.deepEqual(await lists(scattered),[[2,1,0,2,0,3,0,4,0]]); const at=x.read(out+12); assert.ok(x.heap.live.has(at)); await x.release(x.read(owner)); assert.ok(!x.heap.live.has(at));
  assert.deepEqual(await lists(await samples(x,planar,await block(x,[[1,0,2,0,3,0,4,0]]),2)),[[1,1,0,2,0],[1,3,0,4,0]]);
});

test('an AudioBufferList becomes the data of a sample buffer, and frames copy back',async t=>{
  const x=await mediaFixture(t), format=await describe(x,planar), timing=x.words(1,0,8000,VALID,0,0,...start,0,0,0,0,0,0);
  const buffer=await x.create('_CMSampleBufferCreate',0,0,0,0,0,format,3,1,timing,0,0), source=list(x,[1,6,x.bytes(1,0,2,0,3,0)],[1,6,x.bytes(4,0,5,0,6,0)]);
  const target=[x.bytes(9,9,9,9),x.bytes(9,9,9,9)], into=list(x,...target.map(at=>[1,4,at])), copy=(from,frames)=>x.status('_CMSampleBufferCopyPCMDataIntoAudioBufferList',buffer,from,frames,into);
  assert.equal(await copy(0,1),-12733);
  assert.equal(await x.status('_CMSampleBufferSetDataBufferFromAudioBufferList',buffer,0,0,0,source),0); assert.equal(await x.status('_CMSampleBufferSetDataBufferFromAudioBufferList',buffer,0,0,0,source),-12732);
  assert.equal(await copy(1,2),0); assert.deepEqual(target.map(at=>x.get(at,4)),[[2,0,3,0],[5,0,6,0]]); assert.equal(await copy(2,2),-12734); assert.equal(await copy(0,3),-12737);
  assert.equal(await x.status('_CMSampleBufferGetSampleSizeArray',buffer,0,0,timing),-12735); assert.equal(await x.status('_CMSampleBufferCallForEachSample',buffer,1,0),-12739);
});

test('packets of variable size keep their descriptions',async t=>{
  const x=await mediaFixture(t), aac={id:'aac ',flags:0,packetBytes:0,packetFrames:1024,frameBytes:0,bits:0}, data=await block(x,[[1,2,3,4,5,6]]);
  const packets=x.words(0,0,0,1,1,0,0,5), buffer=await samples(x,aac,data,2,packets), needed=x.words(0), out=x.heap.zero(32), pointer=x.words(0);
  assert.equal(await seconds(x,buffer,'Duration'),2048/8000); assert.equal(x.f('_CMSampleBufferGetSampleSize',buffer,1),5);
  assert.equal(await x.status('_CMSampleBufferGetAudioStreamPacketDescriptions',buffer,16,out,needed),-12737); assert.equal(x.read(needed),32);
  assert.equal(await x.status('_CMSampleBufferGetAudioStreamPacketDescriptions',buffer,32,out,0),0); assert.deepEqual(x.readWords(out,8),[0,0,0,1,1,0,0,5]);
  const last=await x.create('_CMSampleBufferCopySampleBufferForRange',0,buffer,1,1); assert.equal(await seconds(x,last,'PresentationTimeStamp'),3+1024/8000);
  assert.equal(await x.status('_CMSampleBufferGetAudioStreamPacketDescriptionsPtr',last,pointer,needed),0); const at=x.read(pointer); assert.deepEqual(x.readWords(at,4),[0,0,0,5]); assert.equal(x.read(needed),16);
  await x.release(last); assert.ok(!x.heap.live.has(at)); assert.equal(await samples(x,aac,data,2),-12731);
  const pcm=await samples(x,{},data,1); assert.equal(await x.status('_CMSampleBufferGetAudioStreamPacketDescriptions',pcm,0,0,needed),0); assert.equal(x.read(needed),0);
  const video=await x.create('_CMSampleBufferCreate',0,0,1,0,0,await x.create('_CMVideoFormatDescriptionCreate',0,code('avc1'),1,1,0),0,0,0,0,0); assert.equal(await x.status('_CMSampleBufferGetAudioStreamPacketDescriptions',video,0,0,needed),-12741);
});
