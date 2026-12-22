import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {mediaFixture} from './media-fixture.mjs';

const code=text=>[...text].reduce((value,c)=>value*256+c.charCodeAt(0),0);
const BGRA=code('BGRA'), READ_ONLY=1, big=(x,at)=>new DataView(x.cpu.read(at,4).slice().buffer).getUint32(0);
const dictionary=async(x,entries)=>{const d=await x.send(x.cls('NSMutableDictionary'),'dictionary'); for(const [key,value] of Object.entries(entries)) await x.send(d,'setObject:forKey:',typeof value==='number'&&value<65536?await x.number(value):value,x.constant('kCV'+key)); return d;};
const floats=(x,at,count)=>[...new Float32Array(x.cpu.read(at,count*4).slice().buffer)];
const plane=(x,buffer,index)=>['Width','Height','BytesPerRow','BaseAddress'].map(name=>x.f(`_CVPixelBufferGet${name}OfPlane`,buffer,index));

test('a plain buffer has memory for every row of its format',async t=>{
  const x=await mediaFixture(t);
  for(const [format,pixel] of [[BGRA,4],[code('RGBA'),4],[24,3],[code('L565'),2],[code('L008'),1]]) {
    const buffer=await x.create('_CVPixelBufferCreate',0,30,7,format,0);
    assert.deepEqual(['Width','Height','PixelFormatType','PlaneCount'].map(name=>x.f('_CVPixelBufferGet'+name,buffer)),[30,7,format>>>0,0]);
    assert.equal(x.f('_CVPixelBufferIsPlanar',buffer),0);
    const stride=x.f('_CVPixelBufferGetBytesPerRow',buffer); assert.ok(stride>=30*pixel&&stride%16===0);
    assert.equal(x.f('_CVPixelBufferLockBaseAddress',buffer,0),0);
    const base=x.f('_CVPixelBufferGetBaseAddress',buffer); assert.ok(x.heap.live.get(base)>=stride*7);
    assert.equal(x.f('_CVPixelBufferGetDataSize',buffer),stride*7); assert.deepEqual(plane(x,buffer,0),[0,0,0,0]);
    assert.equal(x.f('_CVPixelBufferUnlockBaseAddress',buffer,0),0);
    assert.equal(x.f('_CFGetTypeID',buffer),x.f('_CVPixelBufferGetTypeID'));
    x.f('_CVPixelBufferRetain',buffer); assert.equal(x.retains(buffer),2); await x.f('_CVPixelBufferRelease',buffer); assert.ok(x.heap.live.has(base));
    await x.f('_CVBufferRelease',buffer); assert.ok(!x.heap.live.has(base));
  }
  assert.equal(await x.f('_CVPixelBufferRetain',0),0); await x.f('_CVPixelBufferRelease',0);
});

test('bi-planar buffers have a luma and a half-size chroma plane',async t=>{
  const x=await mediaFixture(t);
  for(const format of ['420v','420f']) {
    const buffer=await x.create('_CVPixelBufferCreate',0,6,5,code(format),0);
    assert.equal(x.f('_CVPixelBufferIsPlanar',buffer),1); assert.equal(x.f('_CVPixelBufferGetPlaneCount',buffer),2);
    const [luma,chroma]=[plane(x,buffer,0),plane(x,buffer,1)], base=x.f('_CVPixelBufferGetBaseAddress',buffer);
    assert.deepEqual(luma.slice(0,2),[6,5]); assert.deepEqual(chroma.slice(0,2),[3,3]);
    assert.ok(chroma[3]>=luma[3]+luma[2]*5,'planes do not overlap'); assert.deepEqual(plane(x,buffer,2),[0,0,0,0]);
    [luma,chroma].forEach((p,i)=>{assert.equal(base+big(x,base+i*8),p[3]); assert.equal(big(x,base+i*8+4),p[2]);});
    assert.ok(x.f('_CVPixelBufferGetBytesPerRow',buffer)*5>=x.f('_CVPixelBufferGetDataSize',buffer));
  }
});

test('wrong sizes, formats and unbalanced unlocks are refused',async t=>{
  const x=await mediaFixture(t), make=(...args)=>x.create('_CVPixelBufferCreate',0,...args,0);
  assert.equal(await make(0,4,BGRA),-6681); assert.equal(await make(4,4,code('none')),-6680); assert.equal(await make(1<<20,1<<20,BGRA),-6681);
  assert.equal(await x.status('_CVPixelBufferCreate',0,4,4,BGRA,0,0),-6661);
  assert.equal(await x.create('_CVPixelBufferCreate',x.constant('kCFAllocatorNull'),4,4,BGRA,0),-6662);
  const buffer=await make(4,4,BGRA);
  assert.equal(await x.status('_CVPixelBufferUnlockBaseAddress',buffer,0),-6660);
  x.f('_CVPixelBufferLockBaseAddress',buffer,READ_ONLY); assert.equal(await x.status('_CVPixelBufferUnlockBaseAddress',buffer,0),-6660);
  assert.equal(x.f('_CVPixelBufferUnlockBaseAddress',buffer,READ_ONLY),0);
  assert.equal(await x.status('_CVPixelBufferLockBaseAddress',0,0),-6661);
});

test('buffers over the memory of the app give it back',async t=>{
  const x=await mediaFixture(t), calls=[], give=x.callback((...args)=>{calls.push(args); return 0;});
  const pixels=x.bytes(...Array(64).fill(7)), one=await x.create('_CVPixelBufferCreateWithBytes',0,3,4,BGRA,pixels,16,give,77,0);
  assert.equal(x.f('_CVPixelBufferGetBaseAddress',one),pixels); assert.equal(x.f('_CVPixelBufferGetBytesPerRow',one),16);
  assert.equal(calls.length,0); await x.release(one); assert.deepEqual(calls[0].slice(0,2),[77,pixels]);
  const luma=x.bytes(...Array(16).fill(1)), chroma=x.bytes(...Array(8).fill(2)); let addresses;
  const planar=x.callback((context,data,size,count,list)=>{addresses=[context,data,size,count,...x.readWords(list,count)]; return 0;});
  const two=await x.create('_CVPixelBufferCreateWithPlanarBytes',0,4,4,code('420f'),0,0,2,x.words(luma,chroma),x.words(4,2),x.words(4,2),x.words(4,4),planar,88,0);
  assert.deepEqual(plane(x,two,1),[2,2,4,chroma]); assert.equal(x.f('_CVPixelBufferIsPlanar',two),1);
  await x.release(two); assert.deepEqual(addresses,[88,0,0,2,luma,chroma]);
});

test('extended pixels surround the image and repeat its edges',async t=>{
  const x=await mediaFixture(t), attributes=await dictionary(x,{PixelBufferExtendedPixelsLeftKey:1,PixelBufferExtendedPixelsRightKey:2,PixelBufferExtendedPixelsTopKey:1,PixelBufferExtendedPixelsBottomKey:1,PixelBufferBytesPerRowAlignmentKey:32});
  const buffer=await x.create('_CVPixelBufferCreate',0,2,2,code('L008'),attributes), base=x.f('_CVPixelBufferGetBaseAddress',buffer), stride=x.f('_CVPixelBufferGetBytesPerRow',buffer);
  assert.equal(stride,32);
  const out=x.words(0,0,0,0); x.f('_CVPixelBufferGetExtendedPixels',buffer,out,out+4,out+8,out+12); assert.deepEqual(x.readWords(out,4),[1,2,1,1]);
  x.cpu.write(base,Uint8Array.of(1,2)); x.cpu.write(base+stride,Uint8Array.of(3,4));
  assert.equal(x.f('_CVPixelBufferFillExtendedPixels',buffer),0);
  assert.deepEqual([-1,0,1,2].map(y=>x.get(base-1+y*stride,5)),[[1,1,2,2,2],[1,1,2,2,2],[3,3,4,4,4],[3,3,4,4,4]]);
  const packed=await x.create('_CVPixelBufferCreate',0,4,2,code('2vuy'),0);
  assert.equal(await x.status('_CVPixelBufferFillExtendedPixels',packed),-6663);
  assert.equal(await x.create('_CVPixelBufferCreate',0,4,4,BGRA,await dictionary(x,{PixelBufferBytesPerRowAlignmentKey:24})),-6682);
});

test('attachments travel with their mode and set the image geometry',async t=>{
  const x=await mediaFixture(t), make=()=>x.create('_CVPixelBufferCreate',0,720,480,BGRA,0), buffer=await make(), other=await make();
  const aperture=await dictionary(x,{ImageBufferCleanApertureWidthKey:704,ImageBufferCleanApertureHeightKey:470,ImageBufferCleanApertureVerticalOffsetKey:3});
  const aspect=await dictionary(x,{ImageBufferPixelAspectRatioHorizontalSpacingKey:10,ImageBufferPixelAspectRatioVerticalSpacingKey:11});
  await x.f('_CVBufferSetAttachment',buffer,x.constant('kCVImageBufferCleanApertureKey'),aperture,1);
  await x.f('_CVBufferSetAttachment',buffer,x.constant('kCVImageBufferPixelAspectRatioKey'),aspect,0);
  const mode=x.words(9); assert.equal(x.f('_CVBufferGetAttachment',buffer,x.constant('kCVImageBufferCleanApertureKey'),mode),aperture); assert.equal(x.read(mode),1);
  const out=x.heap.zero(16), size=name=>{assert.equal(x.f('_CVImageBufferGet'+name,out,buffer),out); return floats(x,out,name==='CleanRect'?4:2);};
  assert.deepEqual(size('EncodedSize'),[720,480]); assert.deepEqual(size('DisplaySize'),[640,470]); assert.deepEqual(size('CleanRect'),[8,2,704,470]);
  await x.f('_CVBufferPropagateAttachments',buffer,other);
  assert.equal(await x.send(await x.f('_CVBufferGetAttachments',other,1),'count'),1); assert.equal(await x.send(await x.f('_CVBufferGetAttachments',other,0),'count'),0);
  assert.equal(await x.f('_CVBufferGetAttachments',other,7),0);
  await x.f('_CVBufferRemoveAttachment',other,x.constant('kCVImageBufferCleanApertureKey')); assert.equal(await x.send(await x.f('_CVBufferGetAttachments',other,1),'count'),0);
  await x.f('_CVBufferSetAttachments',other,await dictionary(x,{ImageBufferFieldCountKey:2}),1); await x.f('_CVBufferRemoveAllAttachments',other);
  assert.equal(x.f('_CVBufferGetAttachment',other,x.constant('kCVImageBufferFieldCountKey'),0),0);
  assert.equal(x.f('_CVImageBufferIsFlipped',buffer),1); assert.equal(x.f('_CVImageBufferGetColorSpace',buffer),0);
});

test('a video description is made from an image buffer and matches it',async t=>{
  const x=await mediaFixture(t), buffer=await x.create('_CVPixelBufferCreate',0,64,48,BGRA,0);
  await x.f('_CVBufferSetAttachment',buffer,x.constant('kCVImageBufferColorPrimariesKey'),x.constant('kCVImageBufferColorPrimaries_ITU_R_709_2'),1);
  const format=await x.create('_CMVideoFormatDescriptionCreateForImageBuffer',0,buffer);
  assert.equal(x.f('_CMFormatDescriptionGetMediaSubType',format),BGRA);
  assert.equal(await x.text(x.f('_CMFormatDescriptionGetExtension',format,x.constant('kCMFormatDescriptionExtension_ColorPrimaries'))),'ITU_R_709_2');
  assert.equal(await x.send(x.f('_CMFormatDescriptionGetExtension',format,x.constant('kCMFormatDescriptionExtension_BytesPerRow')),'intValue'),256);
  const matches=image=>x.f('_CMVideoFormatDescriptionMatchesImageBuffer',format,image);
  assert.equal(await matches(buffer),1); assert.equal(await matches(await x.create('_CVPixelBufferCreate',0,64,48,BGRA,0)),0,'the color primaries differ');
  assert.equal(await matches(await x.create('_CVPixelBufferCreate',0,64,49,BGRA,0)),0);
  assert.equal(await x.create('_CMVideoFormatDescriptionCreateForImageBuffer',0,0),-12710);
});
