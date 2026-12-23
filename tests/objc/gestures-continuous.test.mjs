import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {gestureApp} from './touch-app.mjs';
import {floatBits, floatFromBits, doubleBits} from '../../src/runtime/ios/abi/scalars.ts';

const State = {Possible:0, Began:1, Changed:2, Ended:3, Cancelled:4, Failed:5};
const names = log => log.map(([name]) => name);

async function recognizer(x, className, target, view) {
  const made = await x.send(await x.send(x.cls(className),'alloc'),'initWithTarget:action:',target,x.sel('act:'));
  await x.send(view,'addGestureRecognizer:',made);
  return made;
}
async function vector(x, self, selector, view = 0) {
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, self, x.sel(selector), view);
  return [floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))];
}

test('a pan begins after the touch slop, reports its translation and ends on lift', async t => {
  const seen = [];
  let pan;
  const app = await gestureApp(t, async (x, app, delegate) => {
    pan = await recognizer(x, 'UIPanGestureRecognizer', delegate, app.view);
    app.onAction = async self => seen.push([await x.send(self,'state'), await vector(x, self, 'translationInView:', app.view)]);
  });
  await app.down(100, 100);
  await app.move(105, 100);
  assert.deepEqual(seen, []);
  await app.move(130, 100);
  await app.move(150, 120);
  await app.up(150, 120);
  assert.deepEqual(seen, [[State.Began, [30, 0]], [State.Changed, [50, 20]], [State.Ended, [50, 20]]]);
  assert.deepEqual(names(app.log).filter(name => name !== 'action'), ['began', 'moved', 'cancelled']);
  assert.equal(await app.x.send(pan,'state'), State.Possible);
});

test('a delegate can keep a pan from beginning', async t => {
  let allowed = 0;
  const seen = [], asked = [];
  const app = await gestureApp(t, async (x, app, delegate) => {
    app.pan = await recognizer(x, 'UIPanGestureRecognizer', delegate, app.view);
    await x.send(app.pan,'setDelegate:',delegate);
    app.shouldBegin = self => { asked.push(self); return allowed; };
    app.onAction = async self => seen.push(await x.send(self,'state'));
  });
  await app.down(100, 100);
  await app.move(130, 100);
  await app.up(130, 100);
  assert.deepEqual([seen, asked[0]], [[], app.pan]);
  allowed = 1;
  await app.down(100, 100);
  await app.move(130, 100);
  await app.up(130, 100);
  assert.deepEqual(seen, [State.Began, State.Ended]);
});

test('setting the translation moves the origin of a running pan', async t => {
  const seen = [];
  const app = await gestureApp(t, async (x, app, delegate) => {
    const pan = await recognizer(x, 'UIPanGestureRecognizer', delegate, app.view);
    app.onAction = async self => {
      if (seen.length === 0) await x.send(self,'setTranslation:inView:',...[0,0].map(floatBits),app.view);
      seen.push(await vector(x, self, 'translationInView:', app.view));
    };
    app.pan = pan;
  });
  await app.down(100, 100);
  await app.move(130, 100);
  await app.move(140, 100);
  assert.deepEqual(seen, [[0, 0], [10, 0]]);
});

test('a long press begins once held, and fails when the finger leaves first', async t => {
  const seen = [];
  const app = await gestureApp(t, async (x, app, delegate) => {
    const press = await recognizer(x, 'UILongPressGestureRecognizer', delegate, app.view);
    await x.send(press,'setMinimumPressDuration:',...doubleWords(0.1));
    app.press = press;
    app.onAction = async self => seen.push(await x.send(self,'state'));
  });
  assert.equal(await app.x.send(app.press,'numberOfTouchesRequired'), 1);
  await app.down(100, 100);
  await app.settle(200);
  await app.up(100, 100);
  assert.deepEqual(seen, [State.Began, State.Ended]);
  seen.length = 0;
  await app.down(100, 100);
  await app.move(160, 100);
  await app.settle(200);
  await app.up(160, 100);
  assert.deepEqual(seen, []);
});

function doubleWords(value) {
  const bits = doubleBits(value);
  return [Number(bits & 0xffffffffn), Number(bits >> 32n)];
}

test('pinch and rotation exclude one another unless the delegate allows both', async t => {
  const seen = [];
  const app = await gestureApp(t, async (x, app, delegate) => {
    await x.send(app.view,'setMultipleTouchEnabled:',1);
    const pinch = await recognizer(x, 'UIPinchGestureRecognizer', delegate, app.view);
    const turn = await recognizer(x, 'UIRotationGestureRecognizer', delegate, app.view);
    await x.send(pinch,'setDelegate:',delegate);
    await x.send(turn,'setDelegate:',delegate);
    app.onAction = async self => seen.push([self === pinch ? 'pinch' : 'rotation', await x.send(self,'state'), floatFromBits(await x.send(self, self === pinch ? 'scale' : 'rotation'))]);
  });
  const spread = async () => {
    await app.down(100, 200, 1);
    await app.down(200, 200, 2);
    await app.move(250, 200, 2);
    await app.up(250, 200, 2);
    await app.up(100, 200, 1);
  };
  await spread();
  assert.deepEqual(seen, [['pinch', State.Began, 1.5], ['pinch', State.Ended, 1.5]]);
  seen.length = 0;
  app.simultaneous = true;
  await app.down(100, 200, 1);
  await app.down(200, 200, 2);
  await app.move(250, 250, 2);
  await app.up(250, 250, 2);
  await app.up(100, 200, 1);
  const states = name => seen.filter(([kind]) => kind === name).map(([, state]) => state);
  assert.deepEqual([states('pinch'), states('rotation')], [[State.Began, State.Ended], [State.Began, State.Ended]]);
  assert.ok(Math.abs(seen.find(([kind]) => kind === 'rotation')[2] - Math.atan2(50, 150)) < 1e-6);
});

test('a screen edge pan starts only near its edge', async t => {
  const seen = [];
  const app = await gestureApp(t, async (x, app, delegate) => {
    const edge = await recognizer(x, 'UIScreenEdgePanGestureRecognizer', delegate, app.view);
    await x.send(edge,'setEdges:',2);
    app.onAction = async self => seen.push(await x.send(self,'state'));
  });
  await app.down(100, 100);
  await app.move(160, 100);
  await app.up(160, 100);
  assert.deepEqual(seen, []);
  await app.down(30, 100);
  await app.move(90, 100);
  await app.up(90, 100);
  assert.deepEqual(seen, [State.Began, State.Ended]);
});

test('a tap that requires a double tap to fail waits for it', async t => {
  const seen = [];
  const app = await gestureApp(t, async (x, app, delegate) => {
    const single = await recognizer(x, 'UITapGestureRecognizer', delegate, app.view);
    const double = await recognizer(x, 'UITapGestureRecognizer', delegate, app.view);
    await x.send(double,'setNumberOfTapsRequired:',2);
    await x.send(single,'requireGestureRecognizerToFail:',double);
    app.single = single; app.double = double;
    app.onAction = async self => seen.push(self === single ? 'single' : 'double');
  });
  await app.down(100, 100);
  await app.up(100, 100);
  assert.deepEqual(seen, []);
  await app.settle(450);
  assert.deepEqual(seen, ['single']);
  seen.length = 0;
  await app.down(100, 100);
  await app.up(100, 100);
  await app.down(100, 100);
  await app.up(100, 100);
  await app.settle(450);
  assert.deepEqual(seen, ['double']);
});
