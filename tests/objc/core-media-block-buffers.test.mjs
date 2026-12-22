import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {mediaFixture} from './media-fixture.mjs';

const BLOCK_FAILED=-12701, NO_SOURCE=-12702, BAD_OFFSET=-12703, BAD_LENGTH=-12704, BAD_POINTER=-12705, EMPTY=-12706, UNALLOCATED=-12707;
const copy=async(x,buffer,offset,length)=>{const at=x.heap.zero(length); assert.equal(await x.status('_CMBlockBufferCopyDataBytes',buffer,offset,length,at),0); return x.get(at,length);};
const memory=(x,address,length,offset=0,count=length,source=0,flags=0)=>x.create('_CMBlockBufferCreateWithMemoryBlock',0,address,length,x.constant('kCFAllocatorNull'),source,offset,count,flags);

test('a block buffer presents a part of its memory and frees it with its allocator',async t=>{
  const x=await mediaFixture(t), block=x.bytes(1,2,3,4,5,6);
  const buffer=await x.create('_CMBlockBufferCreateWithMemoryBlock',0,block,6,0,0,1,4,0);
  assert.equal(x.f('_CMBlockBufferGetDataLength',buffer),4);
  assert.deepEqual(await copy(x,buffer,1,3),[3,4,5]);
  const out=x.words(0,0,0);
  assert.equal(await x.status('_CMBlockBufferGetDataPointer',buffer,1,out,out+4,out+8),0);
  assert.deepEqual(x.readWords(out,3),[3,4,block+2]);
  assert.equal(await x.f('_CFGetTypeID',buffer),x.f('_CMBlockBufferGetTypeID'));
  assert.notEqual(x.heap.live.get(block),undefined);
  await x.release(buffer);
  assert.equal(x.heap.live.get(block),undefined,'the default allocator took the block back');
});

test('references present several buffers as one range',async t=>{
  const x=await mediaFixture(t), first=await memory(x,x.bytes(1,2,3,4),4), second=await memory(x,x.bytes(5,6,7),3);
  const joined=await x.create('_CMBlockBufferCreateEmpty',0,0,0);
  assert.equal(x.f('_CMBlockBufferIsEmpty',joined),1);
  assert.equal(await x.status('_CMBlockBufferAppendBufferReference',joined,first,2,2,0),0);
  assert.equal(await x.status('_CMBlockBufferAppendBufferReference',joined,second,0,0,0),0);
  assert.equal(x.f('_CMBlockBufferGetDataLength',joined),5);
  await x.release(first); await x.release(second);
  assert.deepEqual(await copy(x,joined,0,5),[3,4,5,6,7]);
  assert.deepEqual([[0,2],[1,2],[2,3],[2,0],[0,0]].map(([at,count])=>x.f('_CMBlockBufferIsRangeContiguous',joined,at,count)),[1,0,1,1,0]);
  const temporary=x.heap.zero(5), pointer=x.words(0);
  assert.equal(await x.status('_CMBlockBufferAccessDataBytes',joined,1,3,temporary,pointer),0);
  assert.equal(x.read(pointer),temporary); assert.deepEqual(x.get(temporary,3),[4,5,6]);
  assert.equal(await x.status('_CMBlockBufferAccessDataBytes',joined,3,2,temporary,pointer),0);
  assert.notEqual(x.read(pointer),temporary); assert.deepEqual(x.get(x.read(pointer),2),[6,7]);
  await x.f('_CMBlockBufferReplaceDataBytes',x.bytes(40,50),joined,1,2);
  await x.f('_CMBlockBufferFillDataBytes',9,joined,4,0);
  assert.deepEqual(await copy(x,joined,0,5),[3,40,50,6,9]);
});

test('contiguous copies share memory until a copy is needed',async t=>{
  const x=await mediaFixture(t), bytes=x.bytes(1,2,3,4), buffer=await memory(x,bytes,4);
  const pointerOf=async b=>{const out=x.words(0); assert.equal(await x.status('_CMBlockBufferGetDataPointer',b,0,0,0,out),0); return x.read(out);};
  const shared=await x.create('_CMBlockBufferCreateContiguous',0,buffer,0,0,1,2,0);
  assert.equal(await pointerOf(shared),bytes+1);
  const copied=await x.create('_CMBlockBufferCreateContiguous',0,buffer,0,0,1,0,2);
  assert.notEqual(await pointerOf(copied),bytes+1); assert.deepEqual(await copy(x,copied,0,3),[2,3,4]);
  await x.f('_CMBlockBufferAppendMemoryBlock',buffer,x.bytes(8,9),2,x.constant('kCFAllocatorNull'),0,0,2,0);
  const joined=await x.create('_CMBlockBufferCreateContiguous',0,buffer,0,0,3,3,0);
  assert.equal(x.f('_CMBlockBufferIsRangeContiguous',joined,0,0),1); assert.deepEqual(await copy(x,joined,0,3),[4,8,9]);
});

test('memory arrives late through a custom source that also takes it back',async t=>{
  const x=await mediaFixture(t), calls=[];
  const allocate=x.callback((context,size)=>{calls.push(['allocate',context,size]); return x.heap.zero(size);});
  const free=x.callback((context,block,size)=>{calls.push(['free',context,size]);});
  const source=x.words(0,allocate,free,77), buffer=await memory(x,0,8,0,8,source);
  assert.equal(x.f('_CMBlockBufferIsEmpty',buffer),0);
  assert.equal(await x.status('_CMBlockBufferGetDataPointer',buffer,0,0,0,x.words(0)),UNALLOCATED);
  assert.equal(await x.status('_CMBlockBufferAssureBlockMemory',buffer),0);
  assert.equal(await x.status('_CMBlockBufferFillDataBytes',3,buffer,0,8),0);
  assert.deepEqual(await copy(x,buffer,6,2),[3,3]);
  await x.release(buffer);
  assert.deepEqual(calls,[['allocate',77,8],['free',77,8]]);
  assert.equal(await memory(x,0,8,0,8,x.words(0,0,0,0)),NO_SOURCE);
  assert.equal(await memory(x,0,8,0,8,0,1),BLOCK_FAILED,'kCFAllocatorNull refuses');
});

test('ranges outside a buffer are refused',async t=>{
  const x=await mediaFixture(t), buffer=await memory(x,x.bytes(1,2),2), empty=await x.create('_CMBlockBufferCreateEmpty',0,0,0), at=x.heap.zero(8);
  assert.equal(await x.status('_CMBlockBufferCopyDataBytes',buffer,2,1,at),BAD_OFFSET);
  assert.equal(await x.status('_CMBlockBufferCopyDataBytes',buffer,1,2,at),BAD_LENGTH);
  assert.equal(await x.status('_CMBlockBufferCopyDataBytes',empty,0,1,at),EMPTY);
  assert.equal(await x.status('_CMBlockBufferCopyDataBytes',0,0,1,at),BAD_POINTER);
  assert.equal(await memory(x,x.bytes(1),1,2,0),BAD_OFFSET);
  assert.equal(await memory(x,x.bytes(1),1,0,2),BAD_LENGTH);
  assert.equal(await x.create('_CMBlockBufferCreateWithBufferReference',0,empty,0,1,0),EMPTY);
  assert.equal(await x.status('_CMBlockBufferAppendBufferReference',empty,buffer,0,2,0),0);
  assert.equal(x.f('_CMBlockBufferGetDataLength',0),0);
});

test('attachments hold their values and only some propagate',async t=>{
  const x=await mediaFixture(t), from=await memory(x,x.bytes(1),1), to=await memory(x,x.bytes(1),1);
  const [kept,shared]=[await x.str('kept'),await x.str('shared')], value=await x.array([]), before=x.retains(value);
  await x.f('_CMSetAttachment',from,kept,value,0); await x.f('_CMSetAttachment',from,shared,value,1);
  assert.equal(x.retains(value),before+2);
  const mode=x.words(9);
  assert.equal(x.f('_CMGetAttachment',from,await x.str('shared'),mode),value); assert.equal(x.read(mode),1);
  await x.f('_CMPropagateAttachments',from,to);
  assert.equal(x.f('_CMGetAttachment',to,kept,0),0); assert.equal(x.f('_CMGetAttachment',to,shared,0),value);
  const dictionary=await x.f('_CMCopyDictionaryOfAttachments',0,from,0);
  assert.equal(await x.send(dictionary,'count'),1); assert.equal(await x.send(dictionary,'objectForKey:',kept),value);
  await x.f('_CMRemoveAllAttachments',to);
  assert.equal(await x.f('_CMCopyDictionaryOfAttachments',0,to,1),0);
  await x.f('_CMSetAttachments',to,dictionary,1); await x.release(dictionary);
  assert.equal(x.f('_CMGetAttachment',to,kept,0),value);
  await x.f('_CMRemoveAttachment',to,kept); await x.release(from); await x.release(to);
  assert.equal(x.retains(value),before);
});
