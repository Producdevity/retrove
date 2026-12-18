import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {ImageCompositor} from '../../src/runtime/ios/uikit/image/image-compositor.ts';

test('a frame before any key window removes stale nodes without reading a view', async () => {
  const touched = [];
  const read = view => { touched.push(view); throw new Error(`view ${view} read`); };
  const host = {
    mediaHost: {offsetWidth: 320, offsetHeight: 480, querySelector: () => null, querySelectorAll: () => []},
    data: read,
    displayBounds: read,
    displayPoint: read,
  };
  const compositor = new ImageCompositor(host, {document: {}, images: new Map()}, {});
  let removed = false;
  compositor.nodes.set(0x5000, {remove: () => { removed = true; }});
  await compositor.render(0);
  assert.deepEqual(touched, []);
  assert.equal(removed, true);
  assert.equal(compositor.nodes.size, 0);
});
