import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {mediaFixture} from './media-fixture.mjs';

const code=text=>[...text].reduce((value,c)=>value*256+c.charCodeAt(0),0);
const BGRA=code('BGRA'), VALID=1;
const time=(value,scale)=>scale?[value,0,scale,VALID,0,0]:[0,0,0,0,0,0];
const INVALID_TIME=time(0,0);
const timing=(duration,presentation,decode=INVALID_TIME)=>[...duration,...presentation,...decode];
const readTime=(x,at)=>{const [value,,scale,flags]=x.readWords(at,4); return flags&VALID?value/scale:undefined;};
const at=(x,name,buffer)=>async()=>{const out=x.heap.zero(24); assert.equal(await x.f('_CMSampleBufferGet'+name,out,buffer),out); return readTime(x,out);};
const block=async(x,bytes)=>{const data=await x.create('_CMBlockBufferCreateWithMemoryBlock',0,0,bytes.length,0,0,0,bytes.length,1); assert.equal(await x.f('_CMBlockBufferReplaceDataBytes',x.bytes(...bytes),data,0,bytes.length),0); return data;};
const contents=(x,data)=>{const size=x.f('_CMBlockBufferGetDataLength',data), out=x.heap.zero(size); assert.equal(x.f('_CMBlockBufferCopyDataBytes',data,0,size,out),0); return x.get(out,size);};
const format=x=>x.create('_CMFormatDescriptionCreate',0,code('vide'),code('avc1'),0);
/** Three samples of 1, 2 and 3 bytes, decoded in order and shown as 0, 2, 1. */
const three=async(x,ready=1,callback=0,refcon=0)=>x.create('_CMSampleBufferCreate',0,await block(x,[1,2,3,4,5,6]),ready,callback,refcon,await format(x),3,
  3,x.words(...timing(time(1,10),time(10,10),time(5,10)),...timing(time(1,10),time(12,10),time(6,10)),...timing(time(1,10),time(11,10),time(7,10))),3,x.words(1,2,3));
const rangeOf=(x,buffer,start,count)=>x.create('_CMSampleBufferCopySampleBufferForRange',0,buffer,start,count);

test('a sample buffer reports its samples, sizes and times',async t=>{
  const x=await mediaFixture(t), buffer=await three(x), get=name=>at(x,name,buffer)();
  assert.equal(x.f('_CMSampleBufferGetNumSamples',buffer),3); assert.equal(x.f('_CMSampleBufferGetTotalSampleSize',buffer),6); assert.equal(x.f('_CMSampleBufferGetSampleSize',buffer,1),2); assert.equal(x.f('_CMSampleBufferGetSampleSize',buffer,3),0);
  assert.equal(await get('Duration'),0.3); assert.equal(await get('PresentationTimeStamp'),1); assert.equal(await get('DecodeTimeStamp'),0.5);
  const needed=x.words(0), room=x.heap.zero(216);
  assert.equal(await x.status('_CMSampleBufferGetSampleTimingInfoArray',buffer,1,room,needed),-12737); assert.equal(x.read(needed),3);
  assert.equal(await x.status('_CMSampleBufferGetSampleTimingInfoArray',buffer,3,room,0),0); assert.equal(readTime(x,room+72+24),1.2);
  assert.equal(await x.status('_CMSampleBufferGetSampleSizeArray',buffer,3,room,needed),0); assert.deepEqual(x.readWords(room,3),[1,2,3]);
  assert.equal(await x.status('_CMSampleBufferGetSampleTimingInfo',buffer,2,room),0); assert.equal(readTime(x,room+48),0.7); assert.equal(await x.status('_CMSampleBufferGetSampleTimingInfo',buffer,3,room),-12734);
  assert.equal(x.f('_CFGetTypeID',buffer),x.f('_CMSampleBufferGetTypeID'));
  const data=x.f('_CMSampleBufferGetDataBuffer',buffer), kept=x.retains(data); x.f('_CFRetain',data); await x.release(buffer); assert.equal(x.retains(data),kept);
});

test('one timing and one size describe every sample',async t=>{
  const x=await mediaFixture(t), buffer=await x.create('_CMSampleBufferCreate',0,await block(x,Array(8).fill(0)),1,0,0,await format(x),4,1,x.words(...timing(time(1,4),time(3,1))),1,x.words(2));
  const out=x.heap.zero(72); assert.equal(await at(x,'Duration',buffer)(),1); assert.equal(x.f('_CMSampleBufferGetTotalSampleSize',buffer),8);
  x.f('_CMSampleBufferGetSampleTimingInfo',buffer,3,out); assert.equal(readTime(x,out+24),3.75); assert.equal(readTime(x,out+48),undefined);
  assert.equal(await x.create('_CMSampleBufferCreate',0,0,1,0,0,0,4,2,out,0,0),-12738); assert.equal(await x.create('_CMSampleBufferCreate',0,0,1,0,0,0,1,1,0,0,0),-12731);
  const marker=await x.create('_CMSampleBufferCreate',0,0,0,0,0,0,0,0,0,0,0); assert.equal(x.f('_CMSampleBufferDataIsReady',marker),1);
  assert.equal(await x.status('_CMSampleBufferGetSampleSizeArray',marker,0,0,out),-12735); assert.equal(await x.status('_CMSampleBufferGetSampleTimingInfoArray',marker,0,0,out),-12736); assert.equal(await at(x,'Duration',marker)(),undefined);
});

test('data becomes ready through the callback, and for buffers that track it',async t=>{
  const x=await mediaFixture(t), calls=[]; let result=1;
  const buffer=await three(x,0,x.callback((...args)=>{calls.push(args.slice(0,2)); return result;}),66), ready=target=>x.f('_CMSampleBufferDataIsReady',target);
  const copy=await x.create('_CMSampleBufferCreateCopy',0,buffer);
  assert.equal(ready(copy),0); assert.equal(await x.status('_CMSampleBufferMakeDataReady',copy),-12733); assert.deepEqual(calls,[[buffer,66]]);
  result=0; assert.equal(await x.status('_CMSampleBufferMakeDataReady',copy),0); assert.equal(ready(buffer),1); assert.equal(ready(copy),1);
  const empty=await x.create('_CMSampleBufferCreate',0,0,0,0,0,0,1,0,0,0,0), data=await block(x,[1]);
  assert.equal(await x.status('_CMSampleBufferMakeDataReady',empty),-12733);
  assert.equal(await x.status('_CMSampleBufferTrackDataReadiness',buffer,copy),-12731,'readiness cannot depend on itself');
  assert.equal(await x.status('_CMSampleBufferSetDataBuffer',empty,data),0); assert.equal(await x.status('_CMSampleBufferSetDataBuffer',empty,data),-12732);
  x.f('_CMSampleBufferSetDataReady',empty); assert.equal(ready(empty),1); assert.equal(x.f('_CMSampleBufferGetDataBuffer',empty),data);
});

test('invalidation calls back once and closes the buffer',async t=>{
  const x=await mediaFixture(t), buffer=await three(x), calls=[];
  x.f('_CMSampleBufferSetInvalidateCallback',buffer,x.callback((...args)=>{calls.push(args.slice(0,3)); return 0;}),7,8);
  assert.equal(x.f('_CMSampleBufferIsValid',buffer),1); assert.equal(await x.status('_CMSampleBufferInvalidate',buffer),0); assert.deepEqual(calls,[[buffer,7,8]]);
  assert.equal(x.f('_CMSampleBufferIsValid',buffer),0); assert.equal(await x.status('_CMSampleBufferInvalidate',buffer),-12744); assert.equal(calls.length,1);
  assert.equal(x.f('_CMSampleBufferGetNumSamples',buffer),0); assert.equal(await x.status('_CMSampleBufferSetDataReady',buffer),-12744);
});

test('ranges and single samples refer to the same data and keep their attachments',async t=>{
  const x=await mediaFixture(t), buffer=await three(x), key=x.constant('kCMSampleAttachmentKey_NotSync'), yes=x.constant('kCFBooleanTrue');
  assert.equal(await x.f('_CMSampleBufferGetSampleAttachmentsArray',buffer,0),0);
  const attachments=await x.f('_CMSampleBufferGetSampleAttachmentsArray',buffer,1); assert.equal(await x.send(attachments,'count'),3); assert.equal(await x.f('_CMSampleBufferGetSampleAttachmentsArray',buffer,0),attachments);
  await x.send(await x.send(attachments,'objectAtIndex:',2),'setObject:forKey:',yes,key);
  await x.f('_CMSetAttachment',buffer,await x.str('Shared'),yes,1); await x.f('_CMSetAttachment',buffer,await x.str('Own'),yes,0);
  const part=await rangeOf(x,buffer,1,2); assert.deepEqual(contents(x,x.f('_CMSampleBufferGetDataBuffer',part)),[2,3,4,5,6]);
  assert.equal(await at(x,'PresentationTimeStamp',part)(),1.1); assert.equal(x.f('_CMSampleBufferGetSampleSize',part,1),3);
  const copied=await x.f('_CMSampleBufferGetSampleAttachmentsArray',part,0); assert.equal(await x.send(await x.send(copied,'objectAtIndex:',1),'objectForKey:',key),yes); assert.equal(await x.send(await x.send(copied,'objectAtIndex:',0),'count'),0);
  assert.equal(x.f('_CMGetAttachment',part,await x.str('Shared'),0),yes); assert.equal(x.f('_CMGetAttachment',part,await x.str('Own'),0),0);
  assert.equal(await rangeOf(x,buffer,2,2),-12734);
  const seen=[]; const each=x.callback((sample,index,context)=>{seen.push([index,context,...contents(x,x.f('_CMSampleBufferGetDataBuffer',sample))]); return index===1?-5:0;});
  assert.equal(await x.status('_CMSampleBufferCallForEachSample',buffer,each,9),-5); assert.deepEqual(seen,[[0,9,1],[1,9,2,3]]);
});

test('copies can change the timing, and output times follow the attachments',async t=>{
  const x=await mediaFixture(t), buffer=await three(x);
  const copy=await x.create('_CMSampleBufferCreateCopyWithNewTiming',0,buffer,1,x.words(...timing(time(1,1),time(20,1),time(18,1)))), get=name=>at(x,name,copy)();
  assert.equal(await get('Duration'),3); assert.equal(await get('OutputPresentationTimeStamp'),20); assert.equal(await get('OutputDuration'),3);
  const seconds=async value=>x.f('_CMTimeCopyAsDictionary',...time(value,1),0), attach=async(name,value)=>x.f('_CMSetAttachment',copy,x.constant('kCMSampleBufferAttachmentKey_'+name),value,1);
  await attach('TrimDurationAtStart',await seconds(1)); assert.equal(await get('OutputPresentationTimeStamp'),21); assert.equal(await get('OutputDuration'),2);
  await attach('SpeedMultiplier',await x.number(2)); assert.equal(await get('OutputDuration'),1); assert.equal(await get('OutputDecodeTimeStamp'),20);
  await attach('Reverse',x.constant('kCFBooleanTrue')); assert.equal(await get('OutputPresentationTimeStamp'),23);
  assert.equal(await x.status('_CMSampleBufferSetOutputPresentationTimeStamp',copy,...time(50,1)),0); assert.equal(await get('OutputPresentationTimeStamp'),50);
  x.f('_CMSampleBufferSetOutputPresentationTimeStamp',copy,...INVALID_TIME); assert.equal(await get('OutputPresentationTimeStamp'),23);
  assert.equal(await x.create('_CMSampleBufferCreateCopyWithNewTiming',0,buffer,2,x.words(0)),-12738);
});

test('an image buffer becomes one sample of a matching format',async t=>{
  const x=await mediaFixture(t), image=await x.create('_CVPixelBufferCreate',0,16,8,BGRA,0), description=await x.create('_CMVideoFormatDescriptionCreateForImageBuffer',0,image), info=x.words(...timing(time(1,30),time(2,1)));
  const buffer=await x.create('_CMSampleBufferCreateForImageBuffer',0,image,1,0,0,description,info);
  assert.equal(x.f('_CMSampleBufferGetImageBuffer',buffer),image); assert.equal(x.f('_CMSampleBufferGetDataBuffer',buffer),0); assert.equal(x.f('_CMSampleBufferGetFormatDescription',buffer),description);
  assert.equal(x.f('_CMSampleBufferGetNumSamples',buffer),1); assert.equal(await at(x,'PresentationTimeStamp',buffer)(),2);
  assert.equal(await x.status('_CMSampleBufferGetSampleSizeArray',buffer,0,0,info),-12735); assert.equal(await x.status('_CMSampleBufferCallForEachSample',buffer,1,0),-12739);
  assert.equal(await x.create('_CMSampleBufferCreateForImageBuffer',0,image,1,0,0,await x.create('_CMVideoFormatDescriptionCreate',0,BGRA,16,9,0),info),-12743);
  assert.equal(x.retains(image),2); await x.release(buffer); assert.equal(x.retains(image),1);
});
