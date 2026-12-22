import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {floatBits} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {Launch:0x7000, Tapped:0x7010, Began:0x7020, Ended:0x7030, Cancelled:0x7040, Receive:0x7050};
const NAMES = new Map([[Guest.Tapped,'tapped'],[Guest.Began,'began'],[Guest.Ended,'ended'],[Guest.Cancelled,'cancelled']]);

function canvas() {
  const target = new EventTarget();
  return Object.assign(target, {
    style: {},
    getBoundingClientRect: () => ({left:0, top:0, width:320, height:480}),
    touch(type, x, y) {
      const event = new Event(type, {cancelable:true});
      target.dispatchEvent(Object.assign(event, {pointerId:1, pointerType:'touch', clientX:x, clientY:y, buttons:1, button:0}));
    },
  });
}

/** Runs an app whose view, inset by 20 points, has one tap recognizer. */
async function tapApp(t, configure = async () => {}) {
  const calls = [], stop = new AbortController(), screen = canvas(), app = {calls, receives:1};
  const x = await fixture(t, async (pc, args) => {
    if (pc === Guest.Receive) return app.receives;
    if (pc === Guest.Began) await app.began?.(args);
    if (pc !== Guest.Launch) { calls.push([NAMES.get(pc), args[2]]); return 0; }
    const frame = values => values.map(floatBits);
    app.window = await x.send(await x.send(x.cls('UIWindow'),'alloc'),'initWithFrame:',...frame([0,0,320,480]));
    app.view = await x.send(await x.send(app.viewClass,'alloc'),'initWithFrame:',...frame([20,20,280,440]));
    await x.send(app.window,'addSubview:',app.view);
    app.recognizer = await x.send(await x.send(x.cls('UITapGestureRecognizer'),'alloc'),'initWithTarget:action:',args[0],x.sel('tapped:'));
    await x.send(app.view,'addGestureRecognizer:',app.recognizer);
    await configure(x, app, args[0]);
    await x.send(app.window,'makeKeyAndVisible');
    return 1;
  }, new Map(), {}, {graphics: () => ({canvas:screen}), signal:stop.signal});
  const delegate = x.instance('TapDelegate', [['application:didFinishLaunchingWithOptions:',Guest.Launch],['tapped:',Guest.Tapped],['gestureRecognizer:shouldReceiveTouch:',Guest.Receive]]);
  app.viewClass = x.instance('TapView', [['touchesBegan:withEvent:',Guest.Began],['touchesEnded:withEvent:',Guest.Ended],['touchesCancelled:withEvent:',Guest.Cancelled]], [], x.cls('UIView'));
  x.install({'__objc_classlist':[delegate,app.viewClass]});
  const name = await x.send(x.cls('NSString'),'stringWithUTF8String:',x.heap.string('TapDelegate'));
  const running = x.f('_UIApplicationMain',1,0,0,name).catch(error => { if (!stop.signal.aborted) throw error; });
  const settle = () => Promise.race([running, new Promise(resolve => setTimeout(resolve, 80))]);
  t.onTestFinished(async () => { stop.abort(); await running; });
  /** Waits for the view to finish its touch, then for anything that follows it. */
  const touchFinished = async () => {
    const deadline = performance.now() + 5000;
    while (!calls.some(([name]) => name === 'ended' || name === 'cancelled') && performance.now() < deadline) await settle();
    await settle();
  };
  await settle();
  app.tap = async () => {
    screen.touch('pointerdown', 100, 100);
    screen.touch('pointerup', 100, 100);
    await touchFinished();
    return calls.splice(0).map(([name]) => name);
  };
  return Object.assign(app, {x, screen, settle, touchFinished});
}

test('a tap calls the recognizer action and cancels the touch in the view', async t => {
  const app = await tapApp(t);
  assert.equal(await app.x.send(app.recognizer,'view'), app.view);
  assert.deepEqual(await app.tap(), ['began','tapped','cancelled']);
});
test('a recognizer that does not cancel touches lets the view finish them', async t => {
  const app = await tapApp(t, (x, {recognizer}) => x.send(recognizer,'setCancelsTouchesInView:',0));
  assert.deepEqual(await app.tap(), ['began','tapped','ended']);
});
test('a disabled, refused or removed recognizer leaves the touch to the view', async t => {
  const app = await tapApp(t, (x, {recognizer}, delegate) => x.send(recognizer,'setDelegate:',delegate));
  const {x, recognizer, view} = app;
  app.receives = 0;
  assert.deepEqual(await app.tap(), ['began','ended']);
  app.receives = 1;
  assert.deepEqual(await app.tap(), ['began','tapped','cancelled']);
  await x.send(recognizer,'setEnabled:',0);
  assert.deepEqual(await app.tap(), ['began','ended']);
  await x.send(recognizer,'setEnabled:',1);
  await x.send(view,'removeGestureRecognizer:',recognizer);
  assert.deepEqual(await app.tap(), ['began','ended']);
  assert.equal(await x.send(recognizer,'view'), 0);
});
test('a view owns its recognizers', async t => {
  const x = await fixture(t);
  const view = await x.send(x.cls('UIView'),'new'), recognizer = await x.send(x.cls('UITapGestureRecognizer'),'new');
  await x.send(view,'addGestureRecognizer:',recognizer);
  assert.equal(await x.send(recognizer,'retainCount'), 2);
  await x.send(recognizer,'release');
  await x.send(view,'release');
  assert.equal(x.heap.live.has(recognizer), false);
});
test('an event finds the touches that belong to a view', async t => {
  const app = await tapApp(t), {x} = app;
  let inView, inOther;
  app.began = async ([,, touches, event]) => {
    const found = await x.send(event,'touchesForView:',app.view);
    inView = found && await x.send(found,'containsObject:',await x.send(touches,'anyObject'));
    inOther = await x.send(event,'touchesForView:',app.window);
  };
  await app.tap();
  assert.deepEqual([inView, inOther], [1, 0]);
});
test('presenting and dismissing a controller moves its view and calls the completion blocks', async t => {
  const app = await tapApp(t), {x} = app, done = [];
  const block = invoke => { const at = x.heap.zero(20); x.write(at + 12, invoke); return at; };
  const presenter = await x.send(x.cls('UIViewController'),'new'), shown = await x.send(x.cls('UIViewController'),'new');
  const first = block(Guest.Tapped), second = block(Guest.Ended);
  app.calls.splice(0);
  await x.send(presenter,'presentViewController:animated:completion:',shown,0,first);
  assert.equal(await x.send(presenter,'presentedViewController'), shown);
  assert.equal(await x.send(shown,'presentingViewController'), presenter);
  assert.equal(await x.send(await x.send(shown,'view'),'superview'), app.window);
  done.push(...app.calls.splice(0).map(([name]) => name));
  await x.send(shown,'dismissViewControllerAnimated:completion:',0,second);
  assert.equal(await x.send(presenter,'presentedViewController'), 0);
  assert.equal(await x.send(await x.send(shown,'view'),'superview'), 0);
  done.push(...app.calls.splice(0).map(([name]) => name));
  assert.deepEqual(done, ['tapped','ended']);
});

test('a swipe in its direction takes the touch from the view; the other way leaves it', async t => {
  let swipe = 0;
  const app = await tapApp(t, async (x, {view, recognizer}, delegate) => {
    await x.send(view,'removeGestureRecognizer:',recognizer);
    swipe = await x.send(await x.send(x.cls('UISwipeGestureRecognizer'),'alloc'),'initWithTarget:action:',delegate,x.sel('tapped:'));
    await x.send(swipe,'setDirection:',1);
    await x.send(view,'addGestureRecognizer:',swipe);
  });
  const drag = async direction => {
    app.screen.touch('pointerdown',150,100);
    for (const distance of [20,50,80]) app.screen.touch('pointermove',150 + direction * distance,100);
    app.screen.touch('pointerup',150 + direction * 80,100);
    await app.touchFinished();
    return app.calls.splice(0).map(([name]) => name);
  };
  assert.deepEqual(await drag(1), ['began','tapped','cancelled']);
  assert.deepEqual(await drag(-1), ['began','ended']);
});
