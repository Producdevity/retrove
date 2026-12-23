import {afterEach, beforeEach, test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {elements} from './browser-element.mjs';
import {avFixture, time} from './fixture.mjs';

const LIMIT = 3000, NO_PICTURE = -11821;
beforeEach(() => { vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']}); });
afterEach(() => vi.useRealTimers());
const frames = () => readFile(new URL('../../fixtures/frames.mp4', import.meta.url)).then(bytes => new Uint8Array(bytes));
/** Runs what does not wait for a timer, and says whether the promise has settled. */
async function settled(promise) {
  let done = false;
  promise.finally(() => { done = true; }).catch(() => {});
  for (let left = 200; left && !done; left--) await new Promise(resolve => setImmediate(resolve));
  return done;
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
  const x = await opened(t, {events: ['loadedmetadata']}), first = x.still(x.asset('a.mp4'));
  assert.equal(await settled(first), false);
  await vi.advanceTimersByTimeAsync(LIMIT);
  assert.equal(await first, NO_PICTURE);
  for (const asset of [x.asset('a.mp4'), x.asset('a.mp4')]) {
    const again = x.still(asset);
    assert.equal(await settled(again), true);
    assert.equal(await again, NO_PICTURE);
  }
});
test('a file that the app writes anew gets another chance', async t => {
  const x = await opened(t, {events: ['loadedmetadata']}), bytes = await frames(), first = x.still(x.file(bytes));
  assert.equal(await settled(first), false);
  await vi.advanceTimersByTimeAsync(LIMIT);
  await first;
  assert.equal(await settled(x.still(x.file(bytes))), true);
  const other = x.still(x.file([...bytes, 0, 0, 0, 8, 102, 114, 101, 101]));
  assert.equal(await settled(other), false);
  await vi.advanceTimersByTimeAsync(LIMIT);
  assert.equal(await other, NO_PICTURE);
});
test('metadata that was late once is read from the file at once from then on', async t => {
  const x = await opened(t, {events: []}), duration = async () => x.seconds(await x.structure(await x.asset('a.mp4'), 'duration', 6)), first = duration();
  assert.equal(await settled(first), false);
  await vi.advanceTimersByTimeAsync(LIMIT);
  assert.ok(Math.abs(await first - 1.2) < 0.01);
  const again = duration();
  assert.equal(await settled(again), true);
  assert.equal(await again, await first);
});
