import {avFixture, time} from '../objc/av/fixture.mjs';

export const BGRA = 0x42475241, VIDEO_RANGE = 0x34323076, FULL_RANGE = 0x34323066, LPCM = 0x6c70636d;
export const RATE = 30, FRAMES = 60;
const COLOURS = [[235, 16, 16], [16, 200, 16], [16, 16, 235], [235, 235, 235]], BITS = 8;

/** A runtime with the clip in its bundle, whose movies show in `stage`. It has the CPU that the app has on a phone, which takes less memory. */
export async function guest(stage, clip) {
  const ending = [], close = () => { for (const end of ending.splice(0)) end(); };
  const x = await avFixture({onTestFinished: end => ending.push(end)}, {'clip.mp4': clip}, {mediaHost: stage, cpu: 'own'}).catch(error => { close(); throw Error('The runtime cannot start: ' + (error?.message ?? error)); });
  const mode = await x.str('kCFRunLoopDefaultMode');
  const turn = async () => { await x.f('_CFRunLoopRunInMode', mode, 0, 0, 0); await x.objc.pumpMovies(); await new Promise(resolve => setTimeout(resolve, 2)); };
  const until = async (done, limit = 15000) => { const start = performance.now(); while (!(await done())) { if (performance.now() - start > limit) throw Error('It never happened'); await turn(); } return performance.now() - start; };
  const path = name => x.str('/Documents/' + name), fileURL = async name => x.send(x.cls('NSURL'), 'fileURLWithPath:', await path(name));
  const written = async name => x.send(x.cls('AVURLAsset'), 'URLAssetWithURL:options:', await fileURL(name), 0);
  const store = async (name, bytes) => x.send(await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.bytes(...bytes), bytes.length), 'writeToFile:atomically:', await path(name), 0);
  const contents = async name => { const data = await x.send(x.cls('NSData'), 'dataWithContentsOfFile:', await path(name)); return data && x.cpu.read(await x.send(data, 'bytes'), await x.send(data, 'length')).slice(); };
  /** Red, green and blue at a place of a pixel buffer. */
  const colour = async (buffer, x0, y0) => {
    await x.f('_CVPixelBufferLockBaseAddress', buffer, 1);
    const format = await x.f('_CVPixelBufferGetPixelFormatType', buffer), read = (at, count) => [...x.cpu.read(at, count)];
    let rgb;
    if (format === BGRA) rgb = read(await x.f('_CVPixelBufferGetBaseAddress', buffer) + y0 * await x.f('_CVPixelBufferGetBytesPerRow', buffer) + x0 * 4, 3).reverse();
    else {
      const plane = async (index, px, py, count) => read(await x.f('_CVPixelBufferGetBaseAddressOfPlane', buffer, index) + py * await x.f('_CVPixelBufferGetBytesPerRowOfPlane', buffer, index) + px, count);
      const [luma] = await plane(0, x0, y0, 1), [cb, cr] = await plane(1, x0 & ~1, y0 >> 1, 2), full = format === FULL_RANGE;
      const y = full ? luma : (luma - 16) * 255 / 219, b = (cb - 128) * (full ? 1 : 255 / 224), r = (cr - 128) * (full ? 1 : 255 / 224);
      // The clip is small, so iOS hands it out in the colours of BT.601 or as the file says: BT.709.
      rgb = [y + 1.5748 * r, y - 0.1873 * b - 0.4681 * r, y + 1.8556 * b];
    }
    await x.f('_CVPixelBufferUnlockBaseAddress', buffer, 1);
    return rgb.map(value => Math.max(0, Math.min(255, Math.round(value))));
  };
  /** The number in a picture and how far its bars are from their colours. */
  const picture = async buffer => {
    const width = await x.f('_CVPixelBufferGetWidth', buffer), height = await x.f('_CVPixelBufferGetHeight', buffer), at = (index, count) => Math.floor((index + 0.5) * width / count);
    let number = 0, off = 0;
    for (let bit = 0; bit < BITS; bit++) number = number * 2 + ((await colour(buffer, at(bit, BITS), Math.floor(height * 0.75)))[1] > 127 ? 1 : 0);
    for (const [index, wanted] of COLOURS.entries()) { const found = await colour(buffer, at(index, COLOURS.length), Math.floor(height * 0.25)); off = Math.max(off, ...wanted.map((value, channel) => Math.abs(value - found[channel]))); }
    return {number, off, width, height};
  };
  /** Numbers, times and colours of all pictures of an asset. */
  const pictures = async (asset, format = BGRA) => {
    const [track] = await x.tracks(asset, 'vide'), output = await x.trackOutput(track, await x.dictionary({PixelFormatType: format})), made = await x.reader(asset, output), found = [];
    await x.send(made, 'startReading');
    for (let buffer; (buffer = await x.send(output, 'copyNextSampleBuffer')); await x.release(buffer)) { const {time: at, image} = await x.sample(buffer); found.push({at, ...await picture(image)}); }
    const error = await x.send(made, 'error');
    if (error) throw Error('AVAssetReader failed with ' + (await x.send(error, 'code') | 0));
    return found;
  };
  /** Mono samples of an asset. */
  const sound = async asset => {
    const [track] = await x.tracks(asset, 'soun');
    if (!track) return new Int16Array();
    const settings = {AVFormatIDKey: LPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: 0, AVLinearPCMIsBigEndianKey: 0, AVLinearPCMIsNonInterleaved: 0};
    const output = await x.trackOutput(track, await x.dictionary(settings)), made = await x.reader(asset, output);
    await x.send(made, 'startReading');
    const parts = await x.drain(output), whole = new Uint8Array(parts.reduce((all, {bytes}) => all + bytes.length, 0));
    let at = 0;
    for (const {bytes} of parts) { whole.set(bytes, at); at += bytes.length; }
    return new Int16Array(whole.buffer);
  };
  return {...x, close, turn, until, path, fileURL, written, store, contents, picture, pictures, sound, time};
}
/** Seconds at which the clicks of the clip start in some sound. */
export function clicks(samples, rate = 44100) {
  const found = [];
  for (let at = 0; at < samples.length; at++) if (Math.abs(samples[at]) > 3000) { found.push(at / rate); at += rate / 4; }
  return found;
}
/** How well pictures match the clip from `first` on: every number once, at its time, in its colours. */
export function judge(pictures, first = 0, count = FRAMES, tolerance = 14) {
  const wrong = pictures.filter(({number, at}, index) => number !== first + index || Math.abs(at - index / RATE) > 0.002), off = Math.max(0, ...pictures.map(picture => picture.off));
  return {good: pictures.length === count && !wrong.length && off <= tolerance, text: `${pictures.length} pictures, ${wrong.length} wrong${wrong.length ? ' ' + JSON.stringify(wrong.slice(0, 4)) : ''}, colours off by at most ${off}`};
}
