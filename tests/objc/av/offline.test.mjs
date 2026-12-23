import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {elements} from './browser-element.mjs';
import {avFixture} from './fixture.mjs';

const offline = vi.hoisted(() => () => { throw new TypeError('Failed to fetch dynamically imported module'); });
vi.mock('../../../src/runtime/ios/avfoundation/reading/install.ts', offline);
vi.mock('../../../src/runtime/ios/avfoundation/reading/context.ts', offline);
vi.mock('../../../src/runtime/ios/avfoundation/logs/item-log.ts', offline);

test('a movie player without its optional code answers as it did before', async t => {
  const {Video} = elements({width: 64, height: 32, duration: 2}), bytes = new Uint8Array(await readFile(new URL('../../fixtures/frames.mp4', import.meta.url)));
  const x = await avFixture(t, {'a.mp4': bytes}, {video: () => new (class extends Video { dataset = {}; })()});
  const player = await x.send(await x.send(x.cls('MPMoviePlayerController'), 'alloc'), 'initWithContentURL:', await x.url('a.mp4'));
  assert.equal(await x.send(player, 'thumbnailImageAtTime:timeOption:', 0, 0, 1), 0);
  for (const name of ['accessLog', 'errorLog', 'timedMetadata']) assert.equal(await x.send(player, name), 0);
});
