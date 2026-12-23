import {coreGraphics} from '../../../src/runtime/graphics/core-graphics/coregraphics.ts';
import {fileImports} from '../../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../../memory-storage.mjs';
import {mediaFixture} from '../media-fixture.mjs';

/** An element that refuses every file, as a browser does with a codec it lacks. */
class DeafVideo extends EventTarget {
  style = {}; error = {code: 4}; paused = true; muted = false; volume = 1; videoWidth = 0; videoHeight = 0; duration = NaN;
  buffered = {length: 0};
  set src(_value) { queueMicrotask(() => this.dispatchEvent(new Event('error'))); }
  pause() {} load() {} remove() {} removeAttribute() {}
}
function pageWith(video) {
  const document = new EventTarget();
  document.createElement = name => name === 'video' ? video() : {getContext: () => null, style: {}};
  return {ownerDocument: document, append() {}};
}
const CMTIME_VALID = 1;
export const time = (value, scale = 600) => [value, Math.floor(value / 2 ** 32), scale, CMTIME_VALID, 0, 0];
export const float = value => new Uint32Array(Float32Array.of(value).buffer)[0];

/** A runtime with `files` in the app's bundle and helpers for the classes that read media. */
export async function avFixture(t, files = {}, {video = () => new DeafVideo(), mediaHost = pageWith(video), cpu} = {}) {
  const bundle = new Map(Object.entries(files).map(([name, bytes]) => ['Payload/Test.app/' + name, bytes]));
  const ipaParts = {entries: new Map([...bundle].map(([path, bytes]) => [path, {size: bytes.length}])), assetBlob: async path => new Blob([bundle.get(path)])};
  const x = await mediaFixture(t, (cpu, heap) => {
    const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {}, has: path => bundle.has(path), read: async path => bundle.get(path), ...ipaParts};
    const files = fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage());
    return {mediaHost, sys: {readFile: files.readFile, replaceFile: files.replaceFile, checkWritable: files.checkWritable, funcs: {...files, ___error: () => errno}}};
  }, {bundle, ipaParts, cpu});
  const quartz = coreGraphics(x.cpu, x.heap, x.objc);
  x.objc.attachCoreGraphics(quartz);
  const deliver = async (queue, block, args, done) => { await blocks.get(block)(...args, queue); await done?.(); }, blocks = new Map();
  x.objc.setDispatch({copy: async value => value, release: async () => {}, retainQueue: () => {}, releaseQueue: async () => {}, pollMain: async () => false, enqueue: deliver, enqueueGlobal: (...call) => deliver('global', ...call)});
  /** A block that runs `run` with its arguments and the queue it was put on. */
  const block = run => { const pointer = x.heap.zero(20); blocks.set(pointer, run); return pointer; };
  const structure = async (self, selector, words, ...args) => {
    const at = x.heap.zero(words * 4);
    await x.f('_objc_msgSend_stret', at, self, x.sel(selector), ...args);
    return x.readWords(at, words);
  };
  const seconds = words => (words[0] + (words[1] | 0) * 2 ** 32) / words[2];
  const url = async name => {
    const path = await x.str('/Payload/Test.app/' + name);
    return x.send(x.cls('NSURL'), 'fileURLWithPath:', path);
  };
  const asset = async name => x.send(x.cls('AVURLAsset'), 'URLAssetWithURL:options:', await url(name), 0);
  const tracks = async (pointer, type) => x.list(await x.send(pointer, 'tracksWithMediaType:', await x.str(type)));
  const dictionary = async entries => {
    const result = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
    for (const [key, value] of Object.entries(entries))
      await x.send(result, 'setObject:forKey:', await (typeof value === 'number' ? x.send(x.cls('NSNumber'), 'numberWithDouble:', ...new Uint32Array(Float64Array.of(value).buffer)) : value), await x.str(key));
    return result;
  };
  /** The presentation time, duration, frame count and bytes of a sample buffer. */
  const sample = async buffer => {
    const at = x.heap.zero(24), read = async name => { await x.f(name, at, buffer); return seconds(x.readWords(at, 6)); };
    const result = {time: await read('_CMSampleBufferGetPresentationTimeStamp'), duration: await read('_CMSampleBufferGetDuration'), count: await x.f('_CMSampleBufferGetNumSamples', buffer), image: await x.f('_CMSampleBufferGetImageBuffer', buffer)};
    const data = await x.f('_CMSampleBufferGetDataBuffer', buffer);
    if (!data) return result;
    const length = await x.f('_CMBlockBufferGetDataLength', data), copy = x.heap.zero(Math.max(1, length));
    await x.f('_CMBlockBufferCopyDataBytes', data, 0, length, copy);
    return {...result, bytes: x.cpu.read(copy, length).slice()};
  };
  /** Reads an output to its end. */
  const drain = async (output, limit = 1000) => {
    const samples = [];
    for (let buffer; samples.length < limit && (buffer = await x.send(output, 'copyNextSampleBuffer')); await x.release(buffer)) samples.push(await sample(buffer));
    return samples;
  };
  const reader = async (pointer, ...outputs) => {
    const made = await x.send(x.cls('AVAssetReader'), 'assetReaderWithAsset:error:', pointer, 0);
    for (const output of outputs) await x.send(made, 'addOutput:', output);
    return made;
  };
  const trackOutput = async (track, settings = 0) => x.send(x.cls('AVAssetReaderTrackOutput'), 'assetReaderTrackOutputWithTrack:outputSettings:', track, settings);
  return {...x, structure, seconds, url, asset, tracks, dictionary, sample, drain, reader, trackOutput, block, quartz};
}

export const shorts = samples => new Int16Array(samples.reduce((all, {bytes}) => { const joined = new Uint8Array(all.length + bytes.length); joined.set(all); joined.set(bytes, all.length); return joined; }, new Uint8Array()).buffer);
