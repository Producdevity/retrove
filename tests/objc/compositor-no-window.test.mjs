import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {ImageCompositor} from '../../src/runtime/ios/uikit/image/image-compositor.ts';

test('a reentrant draw keeps the previous pixels visible and defers invalidation', async () => {
  const pixelCanvas = (width, height) => {
    const canvas = {width, height, style: {}, pixel: 'empty', remove() {}};
    const context = {
      canvas, save() {}, restore() {}, setTransform() {},
      clearRect() { canvas.pixel = 'empty'; },
      drawImage(source) { canvas.pixel = source.pixel; },
    };
    canvas.getContext = () => context;
    return canvas;
  };
  const state = {alpha: 1, bounds: [0, 0, 320, 480], children: []};
  const graphics = {withContext(context, draw) { this.current = context; return draw(); }};
  const store = {document: {}, pixelCanvas, coreGraphics: () => graphics};
  let draws = 0, frames = 0;
  const child = {...state, frame: state.bounds, children: []};
  const layer = {...state, children: []};
  const host = {
    onUIKitFrame: () => frames++,
    mediaHost: {append() {}, querySelector: () => null, querySelectorAll: () => []},
    data: view => [undefined, state, child, layer][view],
    glLayer: view => view === 3,
    read: view => view,
    lookup: view => view === 3 ? undefined : 1,
    async send(view, selector) {
      assert.equal(selector, 'drawRect:');
      const context = graphics.current;
      draws++;
      if (draws === 2) {
        assert.equal(context.canvas.pixel, 'empty');
        state.needsDisplay = true;
        assert.equal(compositor.render(view), undefined);
        await Promise.resolve();
        assert.equal(compositor.nodes.get(view).pixel, 1);
      }
      if (draws === 3) assert.equal(context.canvas.pixel, 2);
      context.canvas.pixel = draws;
    },
  };
  const compositor = new ImageCompositor(host, store, {frame: () => 0});
  await compositor.render(1);
  state.needsDisplay = true;
  await compositor.render(1);
  assert.equal(compositor.nodes.get(1).pixel, 2);
  state.clearsContextBeforeDrawing = 0;
  await compositor.render(1);
  assert.equal(compositor.nodes.get(1).pixel, 3);
  assert.equal(frames, 3);
  await compositor.render(1);
  assert.equal(frames, 3, 'an idle pass does not present');
  state.children = [2];
  state.needsDisplay = true;
  await compositor.render(1);
  assert.equal(draws, 5);
  assert.equal(frames, 4, 'two drawRect: calls in one pass present one frame');
  state.layer = 3;
  child.needsDisplay = true;
  await compositor.render(1);
  assert.equal(frames, 5, 'a visible GL layer alone does not suppress software frames');
});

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
