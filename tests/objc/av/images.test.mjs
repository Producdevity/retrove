import {afterEach, beforeEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {avFixture, float, time} from './fixture.mjs';
import {FakeChunk, fakeDecoder, openFrames} from './fake-decoder.mjs';

let drawn;
/** A canvas that notes how pictures are drawn and holds the last one's number in its red. */
class FakeCanvas {
  constructor(width, height) { this.width = width; this.height = height; }
  getContext() {
    let transform = [1,0,0,1,0,0], number = 0;
    return {canvas: this, setTransform: (...values) => { transform = values; }, clearRect() {},
      drawImage: (source, ...box) => { number = source.number ?? 0; drawn.push({transform: transform.map(value => value + 0), box}); },
      getImageData: (_x, _y, width, height) => ({data: Uint8ClampedArray.from({length: width * height * 4}, (_, at) => at % 4 ? 255 : number)})};
  }
}
beforeEach(() => { drawn = []; vi.stubGlobal('VideoDecoder', fakeDecoder()); vi.stubGlobal('EncodedVideoChunk', FakeChunk); vi.stubGlobal('OffscreenCanvas', FakeCanvas); openFrames.count = 0; });
afterEach(() => vi.unstubAllGlobals());
const movie = async () => new Uint8Array(await readFile(new URL('../../fixtures/frames.mp4', import.meta.url)));
async function open(t, bytes) {
  const x = await avFixture(t, {'a.mp4': bytes ?? await movie()}), asset = await x.asset('a.mp4');
  const generator = await x.send(x.cls('AVAssetImageGenerator'), 'assetImageGeneratorWithAsset:', asset);
  const copy = async at => {
    const [actual, error] = [x.heap.zero(24), x.heap.zero(4)], image = await x.send(generator, 'copyCGImageAtTime:actualTime:error:', ...time(at), actual, error);
    return image ? {image, actual: x.seconds(x.readWords(actual, 6)), size: [x.quartz.pixels(image).width, x.quartz.pixels(image).height]} : await x.send(x.read(error), 'code') | 0;
  };
  return {x, generator, copy};
}
const exactly = async ({x, generator}) => { for (const side of ['Before','After']) await x.send(generator, `setRequestedTimeTolerance${side}:`, ...time(0)); };

test('a picture may come from the key frame before it unless the tolerance is narrow', async t => {
  const opened = await open(t), {copy} = opened;
  assert.equal((await copy(500)).actual, 0.6);
  await exactly(opened);
  const {actual, size} = await copy(500);
  assert.ok(Math.abs(actual - 0.8) < 1e-9);
  assert.deepEqual(size, [32, 16]);
  assert.equal(openFrames.count, 0);
  assert.equal(await copy(900), -11832);
});
test('the nearest key frame stands in for a picture', async t => {
  const {copy} = await open(t);
  assert.equal((await copy(300)).actual, 0.6);
  assert.equal((await copy(60)).actual, 0);
});
test('the ends of the asset show its first and last picture, and nothing lies behind', async t => {
  const opened = await open(t), {x, generator, copy} = opened;
  await exactly(opened);
  const duration = x.seconds(await x.structure(await x.send(generator, 'asset'), 'duration', 6)) * 600;
  assert.ok(Math.abs((await copy(duration)).actual - (await copy(duration - 1)).actual) < 1e-9);
  assert.equal((await copy(-60)).actual, 0);
  assert.equal(await copy(duration + 1), -11832);
});
test('a series goes on after a picture that failed for another reason, and so do later series', async t => {
  const {x, generator} = await open(t), results = [], handler = x.block(async (...words) => { results.push([words[13], words[14] && await x.send(words[14], 'code') | 0]); });
  const times = await x.array(await Promise.all([0, 300].map(value => x.send(x.cls('NSValue'), 'valueWithCMTime:', ...time(value)))));
  const generate = () => x.send(generator, 'generateCGImagesAsynchronouslyForTimes:completionHandler:', times, handler);
  vi.stubGlobal('OffscreenCanvas', class { getContext() { throw new RangeError('no memory'); } });
  await generate();
  await vi.waitFor(() => assert.equal(results.length, 2));
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  await generate();
  await vi.waitFor(() => assert.equal(results.length, 4));
  assert.deepEqual(results, [[1, -11800], [1, -11800], [0, 0], [0, 0]]);
});
test('a picture is made smaller to fit the largest size', async t => {
  const {x, generator, copy} = await open(t);
  await x.send(generator, 'setMaximumSize:', float(16), float(16));
  assert.deepEqual((await copy(0)).size, [16, 8]);
  assert.deepEqual(drawn.at(-1), {transform: [0.5,0,0,0.5,0,0], box: [0,0,32,16]});
});
test('the preferred transform of the track turns the picture when asked', async t => {
  const bytes = await movie(), view = new DataView(bytes.buffer), at = Buffer.from(bytes).indexOf('tkhd') + 4 + 40;
  [0, 65536, 0, -65536, 0, 0, 16 * 65536].forEach((value, index) => view.setInt32(at + index * 4, value));
  const {x, generator, copy} = await open(t, bytes);
  assert.deepEqual((await copy(0)).size, [32, 16]);
  await x.send(generator, 'setAppliesPreferredTrackTransform:', 1);
  assert.deepEqual((await copy(0)).size, [16, 32]);
  assert.deepEqual(drawn.at(-1).transform, [0,1,-1,0,16,0]);
});
test('pictures made in the background come one by one on another queue, and can be cancelled', async t => {
  const {x, generator} = await open(t), results = [];
  let finished;
  const all = new Promise(resolve => { finished = resolve; });
  const handler = x.block(async (...words) => {
    const queue = words.pop();
    results.push([words.slice(0, 3), words[6] !== 0, words[13], words[14] && await x.send(words[14], 'code') | 0, queue]);
    if (results.length === 2) await x.send(generator, 'cancelAllCGImageGeneration');
    if (results.length === 3) finished();
  });
  const at = [0, 900, 300], times = await x.array(await Promise.all(at.map(value => x.send(x.cls('NSValue'), 'valueWithCMTime:', ...time(value)))));
  for (const side of ['Before','After']) await x.send(generator, `setRequestedTimeTolerance${side}:`, ...time(0));
  await x.send(generator, 'generateCGImagesAsynchronouslyForTimes:completionHandler:', times, handler);
  await all;
  assert.deepEqual(results, [[[0,0,600], true, 0, 0, 'global'], [[900,0,600], false, 1, -11832, 'global'], [[300,0,600], false, 2, 0, 'global']]);
});
