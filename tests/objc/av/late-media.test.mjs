import {afterEach, beforeEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {elements} from './browser-element.mjs';
import {avFixture, time} from './fixture.mjs';

const LIMIT = 3000, NO_PICTURE = -11821;
beforeEach(() => { vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']}); });
afterEach(() => vi.useRealTimers());
const frames = () => readFile(new URL('../../fixtures/frames.mp4', import.meta.url)).then(bytes => new Uint8Array(bytes));
/** What a promise comes to and how long it waited. The timers stand still otherwise, so whatever is awaited without this waits for none. */
async function timed(promise) {
  let [waited, done] = [0, false];
  const ended = promise.finally(() => { done = true; });
  for (; !done; waited += 100) { await vi.advanceTimersByTimeAsync(100); await new Promise(resolve => setImmediate(resolve)); }
  return {result: await ended, waited};
}
async function opened(t, options) {
  const {Video, made} = elements({width: 32, height: 16, duration: 1.2, ...options});
  const x = await avFixture(t, {'a.mp4': await frames()}, {video: () => new Video()});
  const still = async asset => {
    const generator = await x.send(x.cls('AVAssetImageGenerator'), 'assetImageGeneratorWithAsset:', await asset), error = x.heap.zero(4);
    assert.equal(await x.send(generator, 'copyCGImageAtTime:actualTime:error:', ...time(0), 0, error), 0);
    return await x.send(x.read(error), 'code') | 0;
  };
  const file = async bytes => {
    const path = await x.str('/Documents/own.mp4');
    await x.send(await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.bytes(...bytes), bytes.length), 'writeToFile:atomically:', path, 0);
    return x.send(x.cls('AVURLAsset'), 'URLAssetWithURL:options:', await x.send(x.cls('NSURL'), 'fileURLWithPath:', path), 0);
  };
  return {...x, made, still, file};
}

test('a file that gives no picture in time holds up an app only once', async t => {
  const x = await opened(t, {events: ['loadedmetadata']}), {result, waited} = await timed(x.still(x.asset('a.mp4')));
  assert.equal(result, NO_PICTURE);
  assert.ok(waited >= LIMIT);
  for (const asset of [x.asset('a.mp4'), x.asset('a.mp4')]) assert.equal(await x.still(asset), NO_PICTURE);
});
test('a file that the app writes anew gets another chance', async t => {
  const x = await opened(t, {events: ['loadedmetadata']}), bytes = await frames();
  await timed(x.still(x.file(bytes)));
  assert.equal(await x.still(x.file(bytes)), NO_PICTURE);
  const {result, waited} = await timed(x.still(x.file([...bytes, 0, 0, 0, 8, 102, 114, 101, 101])));
  assert.equal(result, NO_PICTURE);
  assert.ok(waited >= LIMIT);
});
test('metadata that was late once is read from the file at once from then on', async t => {
  const x = await opened(t, {events: []}), duration = async () => x.seconds(await x.structure(await x.asset('a.mp4'), 'duration', 6)), {result, waited} = await timed(duration());
  assert.ok(Math.abs(result - 1.2) < 0.01);
  assert.ok(waited >= LIMIT);
  assert.equal(await duration(), result);
});
