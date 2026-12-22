import {afterEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {glesImports} from '../../src/runtime/graphics/gles.ts';
import {localGlInvoke} from '../../src/runtime/graphics/host-calls.ts';
import {floatBits} from '../../src/runtime/ios/abi/scalars.ts';
import {mediaFixture} from './media-fixture.mjs';
import {recordingWebGL} from './recording-webgl.mjs';

const code=text=>[...text].reduce((value,c)=>value*256+c.charCodeAt(0),0);
const TEXTURE_2D=0x0de1, FRAMEBUFFER=0x8d40, COLOR0=0x8ce0, READ_ONLY=1;
const GL={RED:0x1903,RGB:0x1907,RGBA:0x1908,LUMINANCE:0x1909,LUMINANCE_ALPHA:0x190a,RG:0x8227,BGRA:0x80e1,BYTE:0x1401,SHORT_565:0x8363};
afterEach(()=>vi.unstubAllGlobals());

async function textures(t,{version=2,age}={}) {
  const x=await mediaFixture(t), web=recordingWebGL(vi,version), api=glesImports(x.cpu,x.heap,()=>web.gl);
  x.objc.attachGraphicsCalls(localGlInvoke(new Map(Object.entries(api))));
  const gl=(name,...args)=>api['_gl'+name](i=>args[i]??0), context=async kind=>x.send(await x.send(x.cls('EAGLContext'),'alloc'),'initWithAPI:',kind);
  const eagl=await context(2); let attributes=0;
  if(age!==undefined) {attributes=await x.send(x.cls('NSMutableDictionary'),'dictionary'); await x.send(attributes,'setObject:forKey:',await x.send(x.cls('NSNumber'),'numberWithDouble:',...new Uint32Array(new Float64Array([age]).buffer)),x.constant('kCVOpenGLESTextureCacheMaximumTextureAgeKey'));}
  const cache=await x.create('_CVOpenGLESTextureCacheCreate',0,attributes,eagl,0);
  const buffer=(w,h,format)=>x.create('_CVPixelBufferCreate',0,w,h,format,0);
  const show=(image,w,h,format,{type=GL.BYTE,plane=0,target=TEXTURE_2D}={})=>x.create('_CVOpenGLESTextureCacheCreateTextureFromImage',0,cache,image,0,target,format===GL.BGRA?GL.RGBA:format,w,h,format,type,plane);
  const name=texture=>x.f('_CVOpenGLESTextureGetName',texture);
  /** Fills the rows of a plane; the padding gets 99. */
  const fill=(image,rows,plane)=>{
    const of=(what)=>plane===undefined?x.f('_CVPixelBufferGet'+what,image):x.f(`_CVPixelBufferGet${what}OfPlane`,image,plane);
    const base=of('BaseAddress'), stride=of('BytesPerRow');
    rows.forEach((row,y)=>x.cpu.write(base+y*stride,Uint8Array.from([...row,...Array(stride-row.length).fill(99)])));
  };
  const lock=(image,flags=0)=>x.f('_CVPixelBufferLockBaseAddress',image,flags), unlock=(image,flags=0)=>x.f('_CVPixelBufferUnlockBaseAddress',image,flags);
  const write=async(image,rows,plane)=>{assert.equal(await lock(image),0); fill(image,rows,plane); assert.equal(unlock(image),0);};
  const draw=(texture,unit=0)=>{gl('ActiveTexture',0x84c0+unit); gl('BindTexture',TEXTURE_2D,texture); gl('DrawArrays',5,0,4); return web.draws.at(-1)[unit];};
  return {...x,web,gl,context,eagl,cache,buffer,show,name,fill,lock,unlock,write,draw};
}

test('a texture shows what the app last wrote to its pixel buffer',async t=>{
  const x=await textures(t), image=await x.buffer(3,2,code('BGRA'));
  await x.write(image,[[1,2,3,4,5,6,7,8,9,10,11,12],[13,14,15,16,17,18,19,20,21,22,23,24]]);
  const texture=await x.show(image,3,2,GL.BGRA), name=x.name(texture);
  assert.ok(name); assert.equal(x.f('_CVOpenGLESTextureGetTarget',texture),TEXTURE_2D); assert.equal(x.f('_CVOpenGLESTextureIsFlipped',texture),1);
  assert.deepEqual(x.draw(name),[3,2,1,4,7,6,5,8,11,10,9,12,15,14,13,16,19,18,17,20,23,22,21,24]);
  const uploads=x.web.uploads.length; x.draw(name); assert.equal(x.web.uploads.length,uploads,'unchanged pixels are not uploaded again');
  assert.equal(x.lock(image,READ_ONLY),0); x.unlock(image,READ_ONLY); x.draw(name); assert.equal(x.web.uploads.length,uploads);
  await x.write(image,[Array(12).fill(7),Array(12).fill(8)]);
  assert.deepEqual(x.draw(name),[...Array(12).fill(7),...Array(12).fill(8)]);
  assert.equal(x.web.alignment(),4,'the unpack alignment of the app is kept');
});

test('writes under a lock that stays held show at the next draw',async t=>{
  const x=await textures(t), image=await x.buffer(1,1,code('BGRA')), name=x.name(await x.show(image,1,1,GL.BGRA));
  x.lock(image); x.fill(image,[[1,2,3,4]]); assert.deepEqual(x.draw(name,3),[3,2,1,4]);
  x.fill(image,[[5,6,7,8]]); assert.deepEqual(x.draw(name,3),[7,6,5,8]);
});

test('each plane of a bi-planar buffer has a texture of its own',async t=>{
  for(const version of [1,2]) {
    const x=await textures(t,{version}), image=await x.buffer(4,2,code('420v'));
    await x.write(image,[[1,2,3,4],[5,6,7,8]],0); await x.write(image,[[10,20,30,40]],1);
    const luma=x.name(await x.show(image,4,2,GL.LUMINANCE)), chroma=x.name(await x.show(image,2,1,GL.LUMINANCE_ALPHA,{plane:1}));
    assert.deepEqual(x.draw(luma,0),[1,2,3,4,5,6,7,8]); assert.deepEqual(x.draw(chroma,1),[10,20,30,40]);
    await x.write(image,[[50,60,70,80]],1); assert.deepEqual(x.draw(chroma,1),[50,60,70,80]);
    const red=await x.show(image,4,2,GL.RED), rg=await x.show(image,2,1,GL.RG,{plane:1});
    if(version===1) {assert.deepEqual([red,rg],[-6683,-6683]); continue;}
    assert.deepEqual(x.draw(x.name(red)),[1,2,3,4,5,6,7,8]); assert.equal(x.web.units[0].internal,0x8229);
    assert.deepEqual(x.draw(x.name(rg)),[50,60,70,80]); assert.equal(x.web.units[0].internal,0x822b);
  }
});

test('24-bit and 565 pixels upload in their own layout',async t=>{
  const x=await textures(t), rgb=await x.buffer(2,1,24), packed=await x.buffer(1,2,code('L565'));
  await x.write(rgb,[[1,2,3,4,5,6]]); await x.write(packed,[[1,2],[3,4]]);
  assert.deepEqual(x.draw(x.name(await x.show(rgb,2,1,GL.RGB))),[1,2,3,4,5,6]);
  assert.deepEqual(x.draw(x.name(await x.show(packed,1,2,GL.RGB,{type:GL.SHORT_565}))),[1,2,3,4]);
});

test('locking a buffer returns what GL drew into its texture',async t=>{
  const x=await textures(t), image=await x.buffer(2,1,code('BGRA')), texture=await x.show(image,2,1,GL.BGRA);
  const base=x.f('_CVPixelBufferGetBaseAddress',image), framebuffer=x.words(0);
  x.gl('GenFramebuffers',1,framebuffer); x.gl('BindFramebuffer',FRAMEBUFFER,x.read(framebuffer));
  x.gl('FramebufferTexture2D',FRAMEBUFFER,COLOR0,TEXTURE_2D,x.name(texture),0);
  const clear=(...rgba)=>{x.gl('ClearColor',...rgba.map(value=>floatBits(value/255))); x.gl('Clear',0x4000);};
  clear(10,20,30,40); assert.equal(await x.lock(image,READ_ONLY),0); assert.deepEqual(x.get(base,8),[30,20,10,40,30,20,10,40]); x.unlock(image,READ_ONLY);
  await x.write(image,[[1,2,3,4,5,6,7,8]]);
  assert.equal(await x.lock(image),0); assert.deepEqual(x.get(base,8),[1,2,3,4,5,6,7,8],'newer pixels of the app stay'); x.unlock(image);
  clear(50,60,70,80); await x.release(texture);
  assert.equal(await x.lock(image,READ_ONLY),0); assert.deepEqual(x.get(base,4),[70,60,50,80],'a released texture leaves its picture');
});

test('clean coordinates follow the clean aperture and the top-down rows',async t=>{
  const x=await textures(t), image=await x.buffer(8,4,code('BGRA')), texture=await x.show(image,8,4,GL.BGRA);
  const corners=()=>{const out=x.words(...Array(8).fill(0)); x.f('_CVOpenGLESTextureGetCleanTexCoords',texture,out,out+8,out+16,out+24); return [...new Float32Array(x.cpu.read(out,32).slice().buffer)];};
  assert.deepEqual(corners(),[0,1,1,1,1,0,0,0]);
  const aperture=await x.send(x.cls('NSMutableDictionary'),'dictionary');
  for(const [key,value] of Object.entries({Width:4,Height:2,HorizontalOffset:1,VerticalOffset:0})) await x.send(aperture,'setObject:forKey:',await x.number(value),x.constant('kCVImageBufferCleanAperture'+key+'Key'));
  await x.f('_CVBufferSetAttachment',image,x.constant('kCVImageBufferCleanApertureKey'),aperture,1);
  assert.deepEqual(corners(),[.375,.75,.875,.75,.875,.25,.375,.25]);
});

test('released textures go with a flush, with age or with their cache',async t=>{
  const x=await textures(t,{age:0}), image=await x.buffer(1,1,code('BGRA')), retains=x.retains(image);
  const texture=await x.show(image,1,1,GL.BGRA), kept=await x.show(image,1,1,GL.BGRA), name=x.name(texture);
  assert.equal(x.f('_CFGetTypeID',texture),x.f('_CVOpenGLESTextureGetTypeID')); assert.equal(x.f('_CFGetTypeID',x.cache),x.f('_CVOpenGLESTextureCacheGetTypeID'));
  await x.f('_CVOpenGLESTextureCacheFlush',x.cache,0); assert.equal(x.web.deleted.length,0); assert.ok(name);
  assert.equal(x.retains(image),retains+2); await x.release(texture); assert.equal(x.retains(image),retains+1); assert.equal(x.web.deleted.length,0);
  await x.f('_CVOpenGLESTextureCacheFlush',x.cache,0); assert.equal(x.web.deleted.length,1);
  await x.write(image,[[1,2,3,4]]); assert.deepEqual(x.draw(x.name(kept)),[3,2,1,4]);
  await x.release(x.cache); await x.release(kept); assert.equal(x.web.deleted.length,2); assert.equal(x.retains(image),retains);
  const aged=await textures(t,{age:0.001}), other=await aged.buffer(1,1,code('BGRA'));
  await aged.release(await aged.show(other,1,1,GL.BGRA)); await new Promise(resolve=>setTimeout(resolve,10));
  await aged.show(other,1,1,GL.BGRA); assert.equal(aged.web.deleted.length,1);
});

test('contexts, targets, sizes and formats that cannot work are refused',async t=>{
  const x=await textures(t), image=await x.buffer(4,4,code('BGRA'));
  assert.equal(await x.create('_CVOpenGLESTextureCacheCreate',0,0,0,0),-6661);
  assert.equal(await x.create('_CVOpenGLESTextureCacheCreate',0,0,await x.context(1),0),-6661);
  assert.equal(await x.show(image,4,4,GL.BGRA,{target:0x8d41}),-6663);
  assert.equal(await x.show(image,5,4,GL.BGRA),-6681); assert.equal(await x.show(image,4,4,GL.LUMINANCE),-6683);
  assert.equal(await x.show(await x.buffer(4,4,code('420f')),4,4,GL.LUMINANCE,{plane:2}),-6661); assert.equal(await x.show(0,4,4,GL.BGRA),-6661);
  assert.equal(x.web.uploads.length,0);
});
