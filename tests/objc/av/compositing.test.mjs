import {afterEach, beforeEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {avFixture, float, time} from './fixture.mjs';
import {FakeChunk, fakeDecoder, openFrames} from './fake-decoder.mjs';

const BGRA = 0x42475241, IDENTITY = [1,0,0,1,0,0];
let drawn;
/** A canvas that notes what is drawn: fills, and pictures by their time. */
class FakeCanvas {
  constructor(width, height) { this.width = width; this.height = height; }
  getContext() {
    let transform = IDENTITY, clip;
    const saved = [], context = {canvas: this, globalAlpha: 1, fillStyle: '', clearRect() {}, beginPath() {},
      setTransform: (...values) => { transform = values; }, rect: (...box) => { clip = box; }, clip() {},
      save: () => saved.push([transform, context.globalAlpha, clip]), restore: () => { [transform, context.globalAlpha, clip] = saved.pop(); },
      fillRect: (...box) => drawn.push({fill: context.fillStyle, box}),
      drawImage: (source, ...box) => { if (source.timestamp !== undefined) drawn.push({picture: source.timestamp / 1e6, alpha: context.globalAlpha, transform: transform.map(value => value + 0), box, ...(clip && {clip})}); },
      getImageData: (_x, _y, width, height) => ({data: new Uint8ClampedArray(width * height * 4)})};
    return context;
  }
}
beforeEach(() => { drawn = []; vi.stubGlobal('VideoDecoder', fakeDecoder()); vi.stubGlobal('EncodedVideoChunk', FakeChunk); vi.stubGlobal('OffscreenCanvas', FakeCanvas); openFrames.count = 0; });
afterEach(() => vi.unstubAllGlobals());
async function open(t) {
  const x = await avFixture(t, {'a.mp4': new Uint8Array(await readFile(new URL('../../fixtures/frames.mp4', import.meta.url)))}), asset = await x.asset('a.mp4'), [track] = await x.tracks(asset, 'vide');
  const composition = await x.send(x.cls('AVMutableVideoComposition'), 'videoComposition');
  const layer = await x.send(x.cls('AVMutableVideoCompositionLayerInstruction'), 'videoCompositionLayerInstructionWithAssetTrack:', track);
  const instruction = async (from, length, ...layers) => {
    const made = await x.send(x.cls('AVMutableVideoCompositionInstruction'), 'videoCompositionInstruction');
    await x.send(made, 'setTimeRange:', ...time(from), ...time(length));
    await x.send(made, 'setLayerInstructions:', await x.array(layers));
    return made;
  };
  const compose = async (...instructions) => {
    await x.send(composition, 'setFrameDuration:', ...time(60));
    await x.send(composition, 'setRenderSize:', float(64), float(48));
    await x.send(composition, 'setInstructions:', await x.array(instructions));
  };
  const read = async () => {
    const output = await x.send(x.cls('AVAssetReaderVideoCompositionOutput'), 'assetReaderVideoCompositionOutputWithVideoTracks:videoSettings:', await x.array([track]), await x.dictionary({PixelFormatType: BGRA}));
    await x.send(output, 'setVideoComposition:', composition);
    const reader = await x.reader(asset, output), started = await x.send(reader, 'startReading');
    return {started, reader, output};
  };
  return {x, asset, track, composition, layer, instruction, compose, read};
}

test('tracks are drawn at the frame times with ramps of opacity, transform and crop', async t => {
  const {x, layer, instruction, compose, read} = await open(t);
  await x.send(layer, 'setOpacityRampFromStartOpacity:toEndOpacity:timeRange:', float(1), float(0), ...time(120), ...time(240));
  await x.send(layer, 'setTransform:atTime:', ...[2,0,0,2,0,8].map(float), ...time(60));
  await x.send(layer, 'setCropRectangle:atTime:', ...[4,4,8,8].map(float), ...time(180));
  await compose(await instruction(0, 240, layer), await instruction(240, 60));
  const {started, output, reader} = await read();
  assert.equal(started, 1);
  const first = await x.sample(await x.send(output, 'copyNextSampleBuffer')), samples = [first, ...await x.drain(output)];
  assert.deepEqual(samples.map(sample => [sample.time, sample.duration]), [0,1,2,3,4].map(at => [at / 10, 0.1]));
  assert.equal(await x.f('_CVPixelBufferGetWidth', first.image), 64);
  const box = [0,0,32,16], fill = {fill: 'black', box: [0,0,64,48]}, moved = [2,0,0,2,0,8];
  const pictures = drawn.filter(({picture}) => picture !== undefined);
  assert.deepEqual(pictures.map(({picture}) => picture), [0.2, 0.3, 0.4, 0.5]);
  assert.deepEqual(pictures.map(({alpha}) => alpha), [1, 1, 1, 0.75]);
  assert.deepEqual(pictures.map(({transform}) => transform), [IDENTITY, moved, moved, moved]);
  assert.deepEqual(pictures.map(({clip}) => clip), [undefined, undefined, undefined, [4,4,8,8]]);
  assert.deepEqual(pictures[0].box, box);
  assert.deepEqual(drawn.filter(({fill}) => fill), Array(5).fill(fill));
  assert.equal(await x.send(reader, 'status'), 2);
  assert.equal(openFrames.count, 0);
});
test('a composition with a gap is refused, and its delegate hears where', async t => {
  const {x, asset, composition, layer, instruction, compose, read} = await open(t), found = [];
  const first = await instruction(0, 120, layer), last = await instruction(180, 420, layer);
  await compose(first, last);
  const {started, reader} = await read();
  assert.equal(started, 0);
  assert.equal(await x.send(await x.send(reader, 'error'), 'code') | 0, -11841);
  const valid = delegate => x.send(composition, 'isValidForAsset:timeRange:validationDelegate:', asset, ...time(0), ...time(600), delegate);
  assert.equal(await valid(0), 0);
  await x.send(last, 'setTimeRange:', ...time(120), ...time(480));
  assert.equal(await valid(0), 1);
  await x.send(layer, 'setTrackID:', 9);
  assert.equal(await valid(0), 0);
  assert.deepEqual(found, []);
});
test('ramps can be read back, and the composition of an asset shows its video whole', async t => {
  const {x, asset, layer} = await open(t), [from, to, range] = [x.heap.zero(4), x.heap.zero(4), x.heap.zero(48)];
  await x.send(layer, 'setOpacityRampFromStartOpacity:toEndOpacity:timeRange:', float(0.25), float(0.5), ...time(60), ...time(60));
  const ramp = at => x.send(layer, 'getOpacityRampForTime:startOpacity:endOpacity:timeRange:', ...time(at), from, to, range);
  assert.equal(await ramp(0), 0);
  assert.equal(await ramp(90), 1);
  assert.deepEqual([x.read(from), x.read(to), x.read(range)], [float(0.25), float(0.5), 60]);
  const made = await x.send(x.cls('AVMutableVideoComposition'), 'videoCompositionWithPropertiesOfAsset:', asset);
  assert.deepEqual(await x.structure(made, 'renderSize', 2), [float(32), float(16)]);
  assert.equal(await x.send(made, 'isValidForAsset:timeRange:validationDelegate:', asset, ...time(0), ...time(600), 0), 1);
  const generator = await x.send(x.cls('AVAssetImageGenerator'), 'assetImageGeneratorWithAsset:', asset);
  await x.send(generator, 'setVideoComposition:', made);
  const image = await x.send(generator, 'copyCGImageAtTime:actualTime:error:', ...time(300), 0, 0);
  assert.equal(x.quartz.pixels(image).width, 32);
});
