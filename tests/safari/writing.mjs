import {BGRA, clicks, FRAMES, judge, LPCM} from './guest.mjs';
import {time} from '../objc/av/fixture.mjs';

const PCM = {AVFormatIDKey: LPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: 0, AVLinearPCMIsBigEndianKey: 0, AVLinearPCMIsNonInterleaved: 0};
/** Writes the clip anew with AVAssetWriter: its pictures, if wanted, and its sound. */
export async function write(x, asset, file, type, pictures) {
  const writer = await x.send(x.cls('AVAssetWriter'), 'assetWriterWithURL:fileType:error:', await x.fileURL(file), await x.str(type), 0), streams = [];
  const add = async (media, reading, writing) => {
    const [track] = await x.tracks(asset, media), output = await x.trackOutput(track, await x.dictionary(reading)), input = await x.send(x.cls('AVAssetWriterInput'), 'assetWriterInputWithMediaType:outputSettings:', await x.str(media), await x.dictionary(writing));
    await x.send(await x.reader(asset, output), 'startReading');
    await x.send(writer, 'addInput:', input);
    streams.push({input, output, done: false});
  };
  if (pictures) await add('vide', {PixelFormatType: BGRA}, {AVVideoCodecKey: Promise.resolve(x.str('avc1')), AVVideoWidthKey: 320, AVVideoHeightKey: 240});
  await add('soun', PCM, PCM);
  await x.send(writer, 'startWriting');
  await x.send(writer, 'startSessionAtSourceTime:', ...time(0));
  await x.until(async () => {
    for (const stream of streams) {
      if (stream.done || !(await x.send(stream.input, 'isReadyForMoreMediaData'))) continue;
      const buffer = await x.send(stream.output, 'copyNextSampleBuffer');
      if (buffer) { await x.send(stream.input, 'appendSampleBuffer:', buffer); await x.release(buffer); }
      else { stream.done = true; await x.send(stream.input, 'markAsFinished'); }
    }
    return streams.every(({done}) => done) || await x.send(writer, 'status') > 1;
  }, 60000);
  await x.send(writer, 'finishWriting');
  const error = await x.send(writer, 'error'), status = await x.send(writer, 'status');
  if (status !== 2) return {good: false, text: `status ${status}, error ${error && await x.send(error, 'code') | 0}`};
  const copy = await x.written(file), at = clicks(await x.sound(copy)), seen = pictures ? judge(await x.pictures(copy), 0, FRAMES, 24) : {good: true, text: 'sound only'};
  return {good: seen.good && at.length === 3 && at.every((click, index) => Math.abs(click - (index + 1) / 2) < 0.003), text: `${seen.text}, clicks at ${at.map(value => value.toFixed(4)).join(', ')}`};
}
/** A link that saves a file which the runtime has written, or undefined when there is none. */
export async function download(x, file) {
  const bytes = await x.contents(file);
  if (!bytes) return undefined;
  const link = document.createElement('a');
  return Object.assign(link, {href: URL.createObjectURL(new Blob([bytes])), download: file, textContent: `Save ${file} (${Math.ceil(bytes.length / 1024)} KB)`, style: 'display: block'});
}
