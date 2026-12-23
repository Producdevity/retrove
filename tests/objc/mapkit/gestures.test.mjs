import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {withFramework} from '../framework.mjs';
import {gestureApp} from '../touch-app.mjs';
import {mapValues, near} from './map-app.mjs';

const MIDDLE = 134217728;

/** A 280 by 440 map, inset by 20 points, with 1000 map points to a screen point around 0, 0. */
async function touchMap(t, configure = async () => {}) {
  const app = await gestureApp(t, async (x, made) => {
    await withFramework(x, 'MapKit');
    x.make = async (name, initializer = 'init', ...args) => x.send(await x.send(x.cls(name), 'alloc'), initializer, ...args);
    made.values = mapValues(x);
    made.map = await x.make('MKMapView', 'initWithFrame:', ...made.values.floats(20, 20, 280, 440));
    await x.send(made.window, 'addSubview:', made.map);
    await x.send(made.map, 'setVisibleMapRect:', ...made.values.words(MIDDLE - 140000, MIDDLE - 220000, 280000, 440000));
    await configure(x, made);
  });
  // The part loads while the app launches.
  while (!app.map) await app.settle();
  await app.settle();
  app.visible = () => app.values.doubles(4, app.map, 'visibleMapRect');
  return app;
}

test('a finger pulls the map along', async t => {
  const app = await touchMap(t);
  await app.down(160, 240);
  await app.move(200, 240);
  await app.move(210, 260);
  await app.settle(300);
  await app.up(210, 260);
  const [x, y, width] = await app.visible();
  assert.ok(near([x, y, width], [MIDDLE - 190000, MIDDLE - 240000, 280000], 1000), String([x - MIDDLE, y - MIDDLE, width]));
});

test('a map that may not scroll stays', async t => {
  const app = await touchMap(t, async (x, {map}) => { await x.send(map, 'setScrollEnabled:', 0); });
  const before = await app.visible();
  await app.down(160, 240);
  await app.move(200, 240);
  await app.up(200, 240);
  assert.deepEqual(await app.visible(), before);
});

test('two fingers that spread zoom in around the place between them', async t => {
  const app = await touchMap(t);
  await app.down(110, 240, 1);
  await app.down(210, 240, 2);
  await app.move(60, 240, 1);
  await app.move(260, 240, 2);
  await app.up(60, 240, 1);
  await app.up(260, 240, 2);
  await app.settle(200);
  const [x, y, width, height] = await app.visible();
  assert.ok(width < 200000 && width > 120000, String(width));
  assert.ok(Math.abs(x + width / 2 - MIDDLE) < 20000 && Math.abs(y + height / 2 - MIDDLE) < 20000);
});

test('a tap selects an annotation, and one beside it lets go', async t => {
  const app = await touchMap(t, async (x, made) => {
    made.pin = await made.values.annotation(0, 0);
    await x.send(made.map, 'addAnnotation:', made.pin);
  });
  await app.settle();
  const selected = async () => app.x.send(await app.x.send(app.map, 'selectedAnnotations'), 'count');
  await app.down(162, 220);
  await app.up(162, 220);
  assert.equal(await selected(), 1);
  await app.settle(400);
  await app.down(60, 400);
  await app.up(60, 400);
  assert.equal(await selected(), 0);
});

test('a held pin that may be dragged takes its annotation along', async t => {
  const app = await touchMap(t, async (x, made) => {
    made.pin = await made.values.annotation(0, 0);
    await x.send(made.map, 'addAnnotation:', made.pin);
  });
  await app.settle();
  const view = await app.x.send(app.map, 'viewForAnnotation:', app.pin), before = await app.visible();
  await app.x.send(view, 'setDraggable:', 1);
  await app.down(162, 220);
  await app.settle(700);
  assert.equal(await app.x.send(view, 'dragState'), 2);
  await app.move(202, 250);
  await app.up(202, 250);
  const [latitude, longitude] = await app.values.doubles(2, app.pin, 'coordinate');
  assert.ok(near([latitude, longitude], [-0.0402331, 0.0536442], 0.0003), String([latitude, longitude]));
  assert.equal(await app.x.send(view, 'dragState'), 0);
  assert.deepEqual(await app.visible(), before);
});
