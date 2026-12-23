import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {audioImports} from '../../src/runtime/audio/units/audio.ts';
import {doubleBits,doubleFromBits,floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';
import { pumpedThreads } from '../../src/runtime/audio/testing/pumped-threads.ts';

const words=value=>{const bits=doubleBits(value);return [Number(bits&0xffffffffn),Number(bits>>32n)];};
async function session(t,callbacks=[]){
  const context={sampleRate:48000,outputLatency:0.01,state:'running'};
  let audio;
  const x=await fixture(t,async(pc,args)=>{callbacks.push([pc,...args]);return 0;},new Map(),(cpu,heap)=>{
    audio=audioImports(cpu,heap,async()=>0,()=>context,pumpedThreads());return {audio};});
  const shared=await x.send(x.cls('AVAudioSession'),'sharedInstance'),text=pointer=>x.objc.stringText(pointer);
  return {x,shared,audio,text,constant:name=>x.read(x.objc.resolveData('_'+name))};
}

test('AVAudioSession is one shared instance with the default category, mode and hardware values',async t=>{
  const {x,shared,text}=await session(t);
  assert.notEqual(shared,0);assert.equal(await x.send(x.cls('AVAudioSession'),'sharedInstance'),shared);
  assert.equal(text(await x.send(shared,'category')),'AVAudioSessionCategorySoloAmbient');
  assert.equal(text(await x.send(shared,'mode')),'AVAudioSessionModeDefault');
  assert.equal(await x.send(shared,'categoryOptions'),0);
  assert.equal(doubleFromBigInt(await x.send(shared,'sampleRate')),48000);
  assert.equal(await x.send(shared,'outputNumberOfChannels'),2);
  assert.equal(await x.send(shared,'inputNumberOfChannels'),0);
  assert.equal(floatFromBits(await x.send(shared,'outputVolume')),1);
  assert.equal(await x.send(shared,'isOtherAudioPlaying'),0);
  assert.equal(await x.send(shared,'isInputAvailable'),0);
});
const doubleFromBigInt=bits=>doubleFromBits(Number(bits&0xffffffffn),Number(bits>>32n));

test('AVAudioSession categories return the exported constants, apply options and report incompatible requests',async t=>{
  const {x,shared,audio,constant,text}=await session(t),error=x.heap.zero(4);
  x.write(error,0);
  assert.equal(await x.send(shared,'setCategory:error:',constant('AVAudioSessionCategoryPlayback'),error),1);
  assert.equal(await x.send(shared,'category'),constant('AVAudioSessionCategoryPlayback'));
  assert.equal(x.read(error),0);
  assert.equal(await x.send(shared,'setCategory:withOptions:error:',constant('AVAudioSessionCategoryPlayback'),1,error),1);
  assert.equal(await x.send(shared,'categoryOptions'),1);
  assert.equal(audio.session.state.options,1);
  assert.equal(await x.send(shared,'setCategory:withOptions:error:',constant('AVAudioSessionCategoryAmbient'),8,error),0);
  const failure=x.read(error);assert.notEqual(failure,0);
  assert.equal(await x.send(failure,'code'),0x21636174);
  assert.equal(text(await x.send(failure,'domain')),'NSOSStatusErrorDomain');
  assert.equal(text(await x.send(shared,'category')),'AVAudioSessionCategoryPlayback');
  assert.equal(await x.send(shared,'setCategory:error:',0,error),0);
  assert.equal(await x.send(shared,'setCategory:error:',x.objc.resolveData('_NSFileSize')&&x.read(x.objc.resolveData('_NSFileSize')),error),0);
  assert.equal(await x.send(shared,'setCategory:error:',constant('AVAudioSessionCategoryPlayAndRecord'),0),1);
  assert.equal(await x.send(shared,'setMode:error:',constant('AVAudioSessionModeGameChat'),error),1);
  assert.equal(await x.send(shared,'mode'),constant('AVAudioSessionModeGameChat'));
  assert.equal(await x.send(shared,'setCategory:error:',constant('AVAudioSessionCategoryAmbient'),0),1);
  assert.equal(await x.send(shared,'mode'),constant('AVAudioSessionModeDefault'));
  assert.equal(await x.send(shared,'setMode:error:',constant('AVAudioSessionModeVoiceChat'),0),0);
  x.heap.free(error);
});

test('AVAudioSession preferences share state with AudioSession and activation stops units like the C call',async t=>{
  const {x,shared,audio}=await session(t),error=x.heap.zero(4);
  assert.equal(await x.send(shared,'setPreferredSampleRate:error:',...words(22050),error),1);
  assert.equal(doubleFromBigInt(await x.send(shared,'preferredSampleRate')),22050);
  assert.equal(audio.session.state.rate,22050);
  assert.equal(await x.send(shared,'setPreferredSampleRate:error:',...words(1),error),0);assert.notEqual(x.read(error),0);
  assert.equal(await x.send(shared,'setPreferredIOBufferDuration:error:',...words(0.01),error),1);
  assert.equal(doubleFromBigInt(await x.send(shared,'IOBufferDuration')),0.01);
  assert.equal(await x.send(shared,'setActive:error:',0,error),1);assert.equal(audio.session.state.active,false);
  assert.equal(await x.send(shared,'setActive:withOptions:error:',1,1,error),1);assert.equal(audio.session.state.active,true);
  x.heap.free(error);
});

test('AVAudioSession describes the built-in speaker route and refuses input and data sources',async t=>{
  const {x,shared,text,constant}=await session(t),error=x.heap.zero(4);
  const route=await x.send(shared,'currentRoute');
  assert.equal(await x.send(await x.send(route,'inputs'),'count'),0);
  const outputs=await x.send(route,'outputs');assert.equal(await x.send(outputs,'count'),1);
  const port=await x.send(outputs,'objectAtIndex:',0);
  assert.equal(await x.send(port,'portType'),constant('AVAudioSessionPortBuiltInSpeaker'));
  assert.equal(text(await x.send(port,'portName')),'Speaker');
  const channels=await x.send(port,'channels');assert.equal(await x.send(channels,'count'),2);
  const second=await x.send(channels,'objectAtIndex:',1);
  assert.equal(await x.send(second,'channelNumber'),2);assert.equal(text(await x.send(second,'owningPortUID')),'Speaker');
  assert.equal(await x.send(await x.send(shared,'availableInputs'),'count'),0);
  assert.equal(await x.send(shared,'preferredInput'),0);assert.equal(await x.send(shared,'inputDataSources'),0);
  assert.equal(await x.send(shared,'overrideOutputAudioPort:error:',0x73706b72,error),1);
  assert.equal(await x.send(shared,'overrideOutputAudioPort:error:',9,error),0);
  assert.equal(await x.send(shared,'setPreferredInputNumberOfChannels:error:',1,error),0);
  assert.equal(await x.send(shared,'setInputGain:error:',0,error),0);
  x.heap.free(error);
});
