import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {mediaFixture} from './media-fixture.mjs';

const code=text=>[...text].reduce((value,c)=>value*256+c.charCodeAt(0),0);
const INVALID=-12710;
const dictionary=async(x,entries)=>{const d=await x.send(x.cls('NSMutableDictionary'),'dictionary'); for(const [key,value] of Object.entries(entries)) await x.send(d,'setObject:forKey:',value,await x.str(key)); return d;};
const floats=(x,at,count)=>[...new Float32Array(x.cpu.read(at,count*4).slice().buffer)];
const asbd=(x,{rate=44100,id='lpcm',flags=12,packetBytes=4,packetFrames=1,frameBytes=4,channels=2,bits=16}={})=>{
  const bytes=new Uint8Array(40), v=new DataView(bytes.buffer); v.setFloat64(0,rate,true);
  [code(id),flags,packetBytes,packetFrames,frameBytes,channels,bits].forEach((n,i)=>v.setUint32(8+i*4,n,true));
  return x.bytes(...bytes);
};

test('a video description keeps a copy of its extensions',async t=>{
  const x=await mediaFixture(t), extensions=await dictionary(x,{FormatName:await x.str('Demo'),Depth:await x.number(24)});
  const format=await x.create('_CMVideoFormatDescriptionCreate',0,code('avc1'),640,480,extensions);
  await x.send(extensions,'removeAllObjects');
  assert.equal(x.f('_CMFormatDescriptionGetMediaType',format),code('vide'));
  assert.equal(x.f('_CMFormatDescriptionGetMediaSubType',format),code('avc1'));
  const size=x.words(0,0); assert.equal(x.f('_CMVideoFormatDescriptionGetDimensions',size,format),size);
  assert.deepEqual(x.readWords(size,2),[640,480]);
  assert.equal(await x.text(x.f('_CMFormatDescriptionGetExtension',format,x.constant('kCMFormatDescriptionExtension_FormatName'))),'Demo');
  assert.equal(await x.send(x.f('_CMFormatDescriptionGetExtensions',format),'count'),2);
  assert.equal(x.f('_CMFormatDescriptionGetExtension',format,await x.str('Missing')),0);
  assert.equal(x.f('_CFGetTypeID',format),x.f('_CMFormatDescriptionGetTypeID'));
  assert.equal(await x.create('_CMVideoFormatDescriptionCreate',0,0,1,1,await dictionary(x,{Bad:x.cls('NSObject')})),INVALID);
});

test('presentation size and clean aperture follow the extensions',async t=>{
  const x=await mediaFixture(t), number=x.number;
  const aperture=await dictionary(x,{Width:await number(704),Height:await number(470),HorizontalOffset:await number(2),VerticalOffset:await number(3)});
  const aspect=await dictionary(x,{HorizontalSpacing:await number(10),VerticalSpacing:await number(11)});
  const format=await x.create('_CMVideoFormatDescriptionCreate',0,code('dvc '),720,480,await dictionary(x,{CVCleanAperture:aperture,CVPixelAspectRatio:aspect}));
  const out=x.heap.zero(16), presentation=(...flags)=>{x.f('_CMVideoFormatDescriptionGetPresentationDimensions',out,format,...flags); return floats(x,out,2);};
  assert.deepEqual(presentation(0,0),[720,480]); assert.deepEqual(presentation(0,1),[704,470]);
  assert.deepEqual(presentation(1,1),[640,470]);
  const rect=top=>{x.f('_CMVideoFormatDescriptionGetCleanAperture',out,format,top); return floats(x,out,4);};
  assert.deepEqual(rect(1),[10,8,704,470]); assert.deepEqual(rect(0),[10,2,704,470]);
  const plain=await x.create('_CMVideoFormatDescriptionCreate',0,code('avc1'),8,6,0);
  x.f('_CMVideoFormatDescriptionGetCleanAperture',out,plain,1); assert.deepEqual(floats(x,out,4),[0,0,8,6]);
  const rational=await dictionary(x,{WidthAsRational:await x.array([await number(9),await number(2)]),Width:await number(4)});
  const exact=await x.create('_CMVideoFormatDescriptionCreate',0,code('avc1'),8,6,await dictionary(x,{CVCleanAperture:rational}));
  x.f('_CMVideoFormatDescriptionGetPresentationDimensions',out,exact,0,1); assert.deepEqual(floats(x,out,2),[4.5,6]);
});

test('descriptions are equal by content, and chosen keys can be ignored',async t=>{
  const x=await mediaFixture(t), make=async(width,entries)=>x.create('_CMVideoFormatDescriptionCreate',0,code('avc1'),width,2,await dictionary(x,entries));
  const one=await make(4,{A:await x.number(1),B:await x.str('b')}), same=await make(4,{B:await x.str('b'),A:await x.number(1)}), other=await make(4,{A:await x.number(1),B:await x.str('c')});
  assert.equal(await x.f('_CMFormatDescriptionEqual',one,same),1); assert.equal(await x.f('_CFEqual',one,same),1);
  assert.equal(await x.f('_CMFormatDescriptionEqual',one,other),0);
  assert.equal(await x.f('_CMFormatDescriptionEqual',one,await make(5,{A:await x.number(1),B:await x.str('b')})),0);
  assert.equal(await x.f('_CMFormatDescriptionEqual',one,0),0);
  assert.equal(await x.f('_CMFormatDescriptionEqualIgnoringExtensionKeys',one,other,await x.str('B'),0),1);
  assert.equal(await x.f('_CMFormatDescriptionEqualIgnoringExtensionKeys',one,other,await x.array([await x.str('A')]),0),0);
  const atoms=async bytes=>make(4,{SampleDescriptionExtensionAtoms:await dictionary(x,{avcC:await x.str(bytes),esds:await x.str('e')})});
  const [left,right]=[await atoms('1'),await atoms('2')];
  assert.equal(await x.f('_CMFormatDescriptionEqual',left,right),0);
  assert.equal(await x.f('_CMFormatDescriptionEqualIgnoringExtensionKeys',left,right,0,await x.str('avcC')),1);
});

test('an audio description owns its format, layout and cookie',async t=>{
  const x=await mediaFixture(t), layout=x.words((101<<16)|2,0,0), cookie=x.bytes(1,2,3);
  const before=x.heap.live.size, format=await x.create('_CMAudioFormatDescriptionCreate',0,asbd(x),12,layout,3,cookie,0);
  assert.equal(x.f('_CMFormatDescriptionGetMediaSubType',format),code('lpcm'));
  const description=x.f('_CMAudioFormatDescriptionGetStreamBasicDescription',format);
  assert.deepEqual(x.get(description,40),x.get(asbd(x),40));
  const size=x.words(0);
  assert.deepEqual(x.get(x.f('_CMAudioFormatDescriptionGetMagicCookie',format,size),3),[1,2,3]); assert.equal(x.read(size),3);
  assert.equal(x.read(x.f('_CMAudioFormatDescriptionGetChannelLayout',format,size)),(101<<16)|2); assert.equal(x.read(size),12);
  const list=x.f('_CMAudioFormatDescriptionGetFormatList',format,size); assert.equal(x.read(size),44);
  assert.deepEqual(x.get(list,40),x.get(description,40)); assert.equal(x.read(list+40),(101<<16)|2);
  assert.equal(x.f('_CMAudioFormatDescriptionGetRichestDecodableFormat',format),list);
  const aac=await x.create('_CMAudioFormatDescriptionCreate',0,asbd(x,{id:'aac ',flags:0,packetBytes:0,packetFrames:1024,frameBytes:0,bits:0}),0,0,0,0,0);
  assert.equal(x.f('_CMAudioFormatDescriptionGetRichestDecodableFormat',aac),0,'there is no AAC decoder');
  assert.equal(x.f('_CMAudioFormatDescriptionGetMagicCookie',aac,size),0); assert.equal(x.read(size),0);
  const twin=await x.create('_CMAudioFormatDescriptionCreate',0,asbd(x),12,layout,2,cookie,0), mask=x.words(0);
  assert.equal(await x.f('_CMAudioFormatDescriptionEqual',format,twin,15,mask),0); assert.equal(x.read(mask),1|4|8);
  assert.equal(await x.f('_CMAudioFormatDescriptionEqual',format,twin,5,mask),1); assert.equal(x.read(mask),5);
  assert.ok(x.heap.live.has(description)); await x.release(format); assert.ok(!x.heap.live.has(description)); assert.ok(before>0);
  const video=await x.create('_CMVideoFormatDescriptionCreate',0,code('avc1'),1,1,0);
  assert.equal(x.f('_CMAudioFormatDescriptionGetStreamBasicDescription',video),0);
});

test('the exported constants hold their real strings',async t=>{
  const x=await mediaFixture(t), text=name=>x.text(x.constant(name));
  assert.equal(await text('kCVImageBufferCleanApertureKey'),'CVCleanAperture');
  assert.equal(await text('kCMFormatDescriptionExtension_CleanAperture'),'CVCleanAperture');
  assert.equal(await text('kCMSampleBufferNotification_DataBecameReady'),'FigSampleBufferDataBecameReady');
  assert.equal(await text('kCMTextMarkupAlignmentType_End'),'CMWDA_end');
  assert.deepEqual(x.readWords(x.objc.resolveData('_kCVIndefiniteTime'),4),[0,0,0,1]);
  assert.deepEqual(x.get(x.objc.resolveData('_kCMTimingInfoInvalid'),72),Array(72).fill(0));
  const keys=x.f('_CMVideoFormatDescriptionGetExtensionKeysCommonWithImageBuffers');
  assert.equal(await x.send(keys,'count'),11); assert.equal((await x.texts(keys))[0],'CVCleanAperture');
});
