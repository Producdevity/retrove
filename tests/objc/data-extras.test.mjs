import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
const BLOCK=0x9000;
const NOT_FOUND=0x7fffffff;
const setup=async(t,body=()=>0)=>{
 const holder={};const x=await fixture(t,(address,args)=>address===BLOCK?holder.body(args):undefined);holder.body=args=>body(args,x);
 const block=x.heap.zero(20);x.write(block+12,BLOCK);return {x,block,...guestValues(x)};
};
const make=async(x,...values)=>{const at=x.heap.alloc(values.length);x.cpu.write(at,Uint8Array.from(values));return x.send(x.cls('NSData'),'dataWithBytes:length:',at,values.length);};
test('data compares by content and searches byte ranges',async t=>{
 const {x,range}=await setup(t),a=await make(x,1,2,3,2,3),b=await make(x,1,2,3,2,3),needle=await make(x,2,3);
 assert.equal(await x.send(a,'isEqualToData:',b),1);assert.equal(await x.send(a,'isEqual:',needle),0);assert.equal(await x.send(a,'hash'),await x.send(b,'hash'));
 assert.deepEqual(await range(a,'rangeOfData:options:range:',needle,0,0,5),[1,2]);assert.deepEqual(await range(a,'rangeOfData:options:range:',needle,1,0,5),[3,2]);
 assert.deepEqual(await range(a,'rangeOfData:options:range:',needle,2,0,5),[NOT_FOUND,0]);assert.deepEqual(await range(a,'rangeOfData:options:range:',needle,0,2,3),[3,2]);
 await assert.rejects(async()=>range(a,'rangeOfData:options:range:',needle,0,3,9),/NSRangeException/);
 await assert.rejects(async()=>range(a,'rangeOfData:options:range:',await make(x),0,0,5),/InvalidArgument/);
});
test('data converts to and from base64',async t=>{
 const {x,text}=await setup(t),data=await make(x,...new TextEncoder().encode('Hello, world!'));
 assert.equal(await text(await x.send(data,'base64EncodedStringWithOptions:',0)),'SGVsbG8sIHdvcmxkIQ==');
 const long=await make(x,...Array.from({length:60},(_,i)=>i)),wrapped=await text(await x.send(long,'base64EncodedStringWithOptions:',1|32));assert.ok(wrapped.includes('\n')&&!wrapped.includes('\r')&&wrapped.split('\n')[0].length===64);
 const str=value=>x.send(x.cls('NSString'),'stringWithUTF8String:',x.heap.string(value));
 const back=await x.send(await x.send(x.cls('NSData'),'alloc'),'initWithBase64EncodedString:options:',await str('SGVsbG8sIHdvcmxkIQ=='),0);assert.equal(await x.send(back,'isEqualToData:',data),1);
 assert.equal(await x.send(await x.send(x.cls('NSData'),'alloc'),'initWithBase64EncodedString:options:',await str('SGVs bG8!'),0),0);
 const lenient=await x.send(await x.send(x.cls('NSData'),'alloc'),'initWithBase64EncodedString:options:',await str('SGVs bG8='),1);assert.equal(await x.send(lenient,'length'),5);
 assert.equal(await x.send(await x.send(data,'base64EncodedDataWithOptions:',0),'length'),20);
});
test('mutable data resets ranges and replaces its contents',async t=>{
 const {x}=await setup(t),data=await x.send(x.cls('NSMutableData'),'dataWithData:',await make(x,1,2,3,4));
 await x.send(data,'resetBytesInRange:',1,2);assert.deepEqual([...x.cpu.read(await x.send(data,'bytes'),4)],[1,0,0,4]);
 await assert.rejects(async()=>x.send(data,'resetBytesInRange:',3,5),/NSRangeException/);
 await x.send(data,'setData:',await make(x,9,8));assert.equal(await x.send(data,'length'),2);assert.deepEqual([...x.cpu.read(await x.send(data,'bytes'),2)],[9,8]);
 const purgeable=await x.send(x.cls('NSPurgeableData'),'dataWithLength:',3);assert.equal(await x.send(purgeable,'length'),3);assert.equal(await x.send(purgeable,'beginContentAccess'),1);assert.equal(await x.send(purgeable,'isContentDiscarded'),0);
});
test('data enumerates its byte range and frees no-copy buffers through the deallocator',async t=>{
 const seen=[];const {x,block}=await setup(t,async args=>{seen.push(args.slice(1,4));return 0;});
 const data=await make(x,5,6,7);await x.send(data,'enumerateByteRangesUsingBlock:',block);assert.equal(seen.length,1);assert.deepEqual(seen[0].slice(1),[0,3]);
 const bytes=x.heap.alloc(2);x.cpu.write(bytes,Uint8Array.of(4,5));seen.length=0;
 const copy=await x.send(await x.send(x.cls('NSData'),'alloc'),'initWithBytesNoCopy:length:deallocator:',bytes,2,block);assert.equal(await x.send(copy,'length'),2);assert.deepEqual(seen[0].slice(0,2),[bytes,2]);
});
