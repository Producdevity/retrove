import {float, time} from '../objc/av/fixture.mjs';
import {BGRA, clicks, FRAMES, FULL_RANGE, guest, judge, RATE, VIDEO_RANGE} from './guest.mjs';
import {download, write} from './writing.mjs';

const list = document.querySelector('#results'), stage = document.querySelector('#stage'), lines = [];
function tell(mark, text) {
  const item = document.createElement('li');
  item.dataset.mark = mark; item.textContent = text;
  list.append(item); lines.push(`${mark} ${text}`);
  return item;
}
const verdict = (good, text) => tell(good ? '✅' : '❌', text);
const supported = async (kind, settings) => { try { return !!(await globalThis[kind].isConfigSupported(settings)).supported; } catch { return false; } };
/** Runs a step, says how long it took and for how long the page stood still. */
async function step(name, run) {
  let last = performance.now(), gap = 0, going = true;
  const tick = () => { const now = performance.now(); gap = Math.max(gap, now - last); last = now; if (going) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const start = performance.now();
  try {
    const {good, text} = await run();
    verdict(good, `${name}: ${text} (${Math.round(performance.now() - start)} ms, longest standstill ${Math.round(gap)} ms)`);
  } catch (error) { verdict(false, `${name}: ${error?.message ?? error}`); } finally { going = false; }
}
let made;
const setUp = () => made ??= fetch(new URL('./clip.mp4', import.meta.url)).then(response => response.arrayBuffer()).then(clip => guest(stage, new Uint8Array(clip)));
const near = (found, wanted, slack) => found.length === wanted.length && found.every((at, index) => Math.abs(at - wanted[index]) <= slack);
const shown = values => values.map(value => value.toFixed(4)).join(', ') || 'none';

async function environment() {
  const avc = {codec: 'avc1.42001f', width: 320, height: 240}, aac = {codec: 'mp4a.40.2', sampleRate: 44100, numberOfChannels: 2, bitrate: 128000};
  tell('ℹ️', navigator.userAgent);
  tell('ℹ️', `secure context ${isSecureContext}, isolated ${crossOriginIsolated}, H.264 decoder ${await supported('VideoDecoder', avc)}, H.264 encoder ${await supported('VideoEncoder', {...avc, bitrate: 1e6})}, AAC encoder ${await supported('AudioEncoder', aac)}, voices ${globalThis.speechSynthesis?.getVoices().length ?? 'no'}`);
}
async function exported(x, file, preset, type, prepare = async () => {}) {
  const session = await x.send(x.cls('AVAssetExportSession'), 'exportSessionWithAsset:presetName:', await x.asset('clip.mp4'), await x.str('AVAssetExportPreset' + preset));
  if (!session) throw Error('no session');
  await x.send(session, 'setOutputURL:', await x.fileURL(file)); await x.send(session, 'setOutputFileType:', await x.str(type)); await prepare(session);
  await x.send(session, 'exportAsynchronouslyWithCompletionHandler:', x.block(() => {}));
  await x.until(async () => await x.send(session, 'status') >= 3, 60000);
  const error = await x.send(session, 'error');
  return {status: await x.send(session, 'status'), code: error ? await x.send(error, 'code') | 0 : 0};
}
async function reading() {
  await environment();
  const x = await setUp(), asset = await x.asset('clip.mp4'), {VideoDecoder} = globalThis;
  if (VideoDecoder) for (const [name, format] of [['BGRA', BGRA], ['420v', VIDEO_RANGE], ['420f', FULL_RANGE]])
    await step(`AVAssetReader ${name} with VideoDecoder`, async () => judge(await x.pictures(asset, format)));
  globalThis.VideoDecoder = undefined;
  const plain = await guest(stage, new Uint8Array(await (await fetch(new URL('./clip.mp4', import.meta.url))).arrayBuffer()));
  await step('AVAssetReader BGRA with a video element', async () => judge(await plain.pictures(await plain.asset('clip.mp4'))));
  globalThis.VideoDecoder = VideoDecoder;
  await step('AVAssetReader sound', async () => { const samples = await x.sound(asset), at = clicks(samples); return {good: Math.abs(samples.length - 88200) <= 1024 && near(at, [0.5, 1, 1.5], 0.002), text: `${samples.length} frames of 88200, clicks at ${shown(at)}`}; });
  await step('AVAssetImageGenerator at 1 s', async () => {
    const generator = await x.send(x.cls('AVAssetImageGenerator'), 'assetImageGeneratorWithAsset:', asset);
    for (const side of ['Before', 'After']) await x.send(generator, `setRequestedTimeTolerance${side}:`, ...time(0));
    const actual = x.words(...Array(6)), image = await x.send(generator, 'copyCGImageAtTime:actualTime:error:', ...time(600), actual, 0), {width, height, rgba} = x.quartz.pixels(image);
    let number = 0;
    for (let bit = 0; bit < 8; bit++) number = number * 2 + (rgba[(Math.floor(height * 0.75) * width + Math.floor((bit + 0.5) * width / 8)) * 4 + 1] > 127 ? 1 : 0);
    return {good: number === RATE, text: `picture ${number} of ${width}x${height} at ${x.seconds(x.readWords(actual, 6))} s`};
  });
  for (const [file, preset, type, slack] of [['same.mp4', 'Passthrough', 'public.mpeg-4', 14], ['high.mov', 'HighestQuality', 'com.apple.quicktime-movie', 24], ['low.mov', 'LowQuality', 'com.apple.quicktime-movie', 40]])
    await step(`AVAssetExportSession ${preset}`, async () => {
      const {status, code} = await exported(x, file, preset, type);
      if (status !== 3) return {good: false, text: `status ${status}, error ${code}`};
      const copy = await x.written(file), {good, text} = judge(await x.pictures(copy), 0, FRAMES, slack), at = clicks(await x.sound(copy));
      return {good: good && near(at, [0.5, 1, 1.5], 0.003), text: `${text}, clicks at ${shown(at)}`};
    });
  const halved = async session => {
    const [track] = await x.tracks(asset, 'soun'), parameters = await x.send(x.cls('AVMutableAudioMixInputParameters'), 'audioMixInputParametersWithTrack:', track), mix = await x.send(x.cls('AVMutableAudioMix'), 'audioMix');
    await x.send(parameters, 'setVolume:atTime:', float(0.5), ...time(0)); await x.send(mix, 'setInputParameters:', await x.send(x.cls('NSArray'), 'arrayWithObject:', parameters)); await x.send(session, 'setAudioMix:', mix);
  };
  await step('AVAssetExportSession with AAC from this browser', async () => {
    const aac = await supported('AudioEncoder', {codec: 'mp4a.40.2', sampleRate: 44100, numberOfChannels: 1, bitrate: 128000}), {status, code} = await exported(x, 'half.m4a', 'AppleM4A', 'com.apple.m4a-audio', halved);
    if (!aac) return {good: status === 4 && code === -11834, text: `no AAC encoder here, so status ${status} and error ${code}`};
    const at = clicks(await x.sound(await x.written('half.m4a')));
    return {good: near(at, [0.5, 1, 1.5], 0.003), text: `status ${status}, error ${code}, clicks at ${shown(at)}`};
  });
  await step('AVAssetWriter with pictures and sound', () => write(x, asset, 'written.mov', 'com.apple.quicktime-movie', true));
  await step('AVAssetWriter with sound', () => write(x, asset, 'written.wav', 'com.microsoft.waveform-audio', false));
  const saved = (await Promise.all(['written.mov', 'written.wav', 'same.mp4', 'high.mov', 'low.mov', 'half.m4a'].map(file => download(x, file)))).filter(Boolean);
  tell('👀', 'Save these files and open them with QuickTime Player: each plays for two seconds with three clicks').append(...saved);
  for (const file of ['high.mov', 'low.mov']) {
    const bytes = await x.contents(file), video = document.createElement('video');
    if (!bytes) continue;
    Object.assign(video, {src: URL.createObjectURL(new Blob([bytes], {type: 'video/mp4'})), controls: true, playsInline: true});
    tell('👀', `${file} should show red, green, blue and white bars like clip.mp4 and play with three clicks`).append(video);
  }
  tell('ℹ️', 'Part 1 is done.');
}
async function playing() {
  const x = await setUp(), asset = await x.asset('clip.mp4'), item = await x.send(x.cls('AVPlayerItem'), 'playerItemWithAsset:', asset), player = await x.send(x.cls('AVPlayer'), 'playerWithPlayerItem:', item);
  const output = await x.send(await x.send(x.cls('AVPlayerItemVideoOutput'), 'alloc'), 'initWithPixelBufferAttributes:', await x.dictionary({PixelFormatType: BGRA})), shownAt = x.words(...Array(6));
  await x.send(item, 'addOutput:', output);
  const started = x.send(player, 'play');
  await x.until(async () => await x.send(item, 'status') === 1); await started;
  await step('AVPlayerItemVideoOutput while playing', async () => {
    const seen = new Map(); let off = 0, slowest = 0;
    await x.until(async () => {
      const now = await x.structure(item, 'currentTime', 6);
      if (await x.send(output, 'hasNewPixelBufferForItemTime:', ...now)) {
        const start = performance.now(), buffer = await x.send(output, 'copyPixelBufferForItemTime:itemTimeForDisplay:', ...now, shownAt);
        slowest = Math.max(slowest, performance.now() - start);
        if (buffer) { const {number} = await x.picture(buffer), at = x.seconds(x.readWords(shownAt, 6)); seen.set(number, at); off = Math.max(off, Math.abs(number / RATE - at)); await x.release(buffer); }
      }
      return x.seconds(now) >= 1.9;
    }, 8000);
    return {good: seen.size >= 40 && off <= 1.5 / RATE, text: `${seen.size} of 60 pictures, their times off by at most ${off.toFixed(3)} s, slowest copy ${slowest.toFixed(1)} ms`};
  });
}
async function mixing() {
  const x = await setUp(), asset = await x.asset('clip.mp4'), item = await x.send(x.cls('AVPlayerItem'), 'playerItemWithAsset:', asset), player = await x.send(x.cls('AVPlayer'), 'playerWithPlayerItem:', item);
  const [track] = await x.tracks(asset, 'soun'), parameters = await x.send(x.cls('AVMutableAudioMixInputParameters'), 'audioMixInputParametersWithTrack:', track), mix = await x.send(x.cls('AVMutableAudioMix'), 'audioMix');
  await x.send(parameters, 'setVolumeRampFromStartVolume:toEndVolume:timeRange:', float(1), float(0.05), ...time(0), ...time(1200));
  await x.send(mix, 'setInputParameters:', await x.send(x.cls('NSArray'), 'arrayWithObject:', parameters));
  await x.send(item, 'setAudioMix:', mix); await x.send(player, 'play');
  await x.until(async () => x.seconds(await x.structure(item, 'currentTime', 6)) >= 1.9);
  tell('👀', 'There were three clicks, each clearly quieter than the one before (0.76, 0.53 and 0.29 of full volume).');
}
async function movies() {
  const x = await setUp(), clip = new Uint8Array(await (await fetch(new URL('./clip.mp4', import.meta.url))).arrayBuffer());
  await x.store('movie.mp4', clip);
  const player = await x.send(await x.send(x.cls('MPMoviePlayerController'), 'alloc'), 'initWithContentURL:', await x.fileURL('movie.mp4'));
  await step('MPMoviePlayerController from Documents', async () => { await x.until(async () => await x.send(player, 'loadState') !== 0); return {good: true, text: `load state ${await x.send(player, 'loadState')}`}; });
  await step('Thumbnail at 1 s', async () => {
    const image = await x.send(player, 'thumbnailImageAtTime:timeOption:', ...new Uint32Array(Float64Array.of(1).buffer), 1), found = x.quartz.pixels(await x.send(image, 'CGImage')), canvas = document.createElement('canvas');
    canvas.width = found.width; canvas.height = found.height;
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(found.rgba), found.width, found.height), 0, 0);
    tell('👀', 'The thumbnail has four coloured bars over 00011110 in black and white').append(canvas);
    return {good: true, text: `${found.width}x${found.height}`};
  });
}
async function speech() {
  const x = await setUp(), heard = [], start = performance.now(), names = ['didStartSpeechUtterance:', 'didFinishSpeechUtterance:', 'didPauseSpeechUtterance:', 'didContinueSpeechUtterance:', 'didCancelSpeechUtterance:', 'willSpeakRangeOfSpeechString:utterance:'];
  const listener = x.instance('SpeechListener' + heard.length + Math.round(start), names.map(name => ['speechSynthesizer:' + name, x.callback((_self, _selector, _from, ...args) => { heard.push(`${name.split(/(?=[A-Z])/)[1]}${name.startsWith('will') ? ' ' + args.slice(0, 2) : ''} @${Math.round(performance.now() - start)}`); return 0; })]));
  x.install({'__objc_classlist': [listener]});
  const synthesizer = await x.send(x.cls('AVSpeechSynthesizer'), 'new');
  await x.send(synthesizer, 'setDelegate:', await x.send(listener, 'new'));
  for (const [text, rate] of [['This is the usual speed.', 0.5], ['This is slow.', 0.25], ['This is fast, about twice the usual speed.', 0.67]]) {
    const utterance = await x.send(x.cls('AVSpeechUtterance'), 'speechUtteranceWithString:', await x.str(text));
    await x.send(utterance, 'setRate:', float(rate)); await x.send(synthesizer, 'speakUtterance:', utterance);
  }
  await x.until(async () => heard.some(line => line.startsWith('Finish')) || !(await x.send(synthesizer, 'isSpeaking')), 20000);
  await x.send(synthesizer, 'pauseSpeakingAtBoundary:', 0); const paused = performance.now(); await x.until(() => performance.now() - paused > 1500); await x.send(synthesizer, 'continueSpeaking');
  await x.until(async () => !(await x.send(synthesizer, 'isSpeaking')), 40000); await x.turn();
  verdict(heard.filter(line => line.startsWith('Finish')).length === 3, `AVSpeechSynthesizer: ${heard.join('; ')}`);
  tell('👀', 'You heard three sentences at the usual, a slow and a fast speed, with a pause of 1.5 s near the start of the second.');
}
async function streaming() {
  const x = await setUp(), address = prompt('Address of an HLS stream with timed ID3 metadata');
  if (!address) return;
  const item = await x.send(x.cls('AVPlayerItem'), 'playerItemWithURL:', await x.send(x.cls('NSURL'), 'URLWithString:', await x.str(address))), player = await x.send(x.cls('AVPlayer'), 'playerWithPlayerItem:', item);
  await x.send(player, 'play');
  await step('timedMetadata of a stream', async () => {
    let items; await x.until(async () => (items = await x.send(item, 'timedMetadata')), 60000);
    return {good: true, text: (await Promise.all((await x.list(items)).map(async entry => `${await x.text(await x.send(entry, 'keySpace'))} ${await x.send(entry, 'stringValue') ? await x.text(await x.send(entry, 'stringValue')) : 'no text'}`))).join('; ')};
  });
}
const PARTS = {'1 Read, convert and write': reading, '2 Play into pixel buffers': playing, '3 Fading clicks': mixing, '4 Movie player': movies, '5 Speech': speech, '6 HLS metadata': streaming};
for (const [name, run] of Object.entries(PARTS)) {
  const button = document.createElement('button');
  button.textContent = name;
  button.onclick = () => run().catch(error => verdict(false, `${name}: ${error?.stack ?? error}`));
  document.querySelector('#buttons').append(button);
}
document.querySelector('#copy').onclick = () => navigator.clipboard.writeText(lines.join('\n'));
if (!isSecureContext) tell('❌', 'Retrove needs HTTPS or localhost; over plain HTTP from another machine nothing here can run.');
globalThis.mediaCheck = {parts: PARTS, lines};
