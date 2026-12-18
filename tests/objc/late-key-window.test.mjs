import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {floatBits} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {Launch:0x7000, Active:0x7010, Began:0x7020};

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

test('touches reach a window that becomes key after launch', async t => {
  const stop = new AbortController(), screen = canvas(), app = {began:0};
  const x = await fixture(t, async pc => {
    if (pc === Guest.Began) { app.began++; return 0; }
    if (pc === Guest.Active) { await x.send(app.window, 'makeKeyAndVisible'); return 0; }
    const frame = values => values.map(floatBits);
    app.window = await x.send(await x.send(x.cls('UIWindow'),'alloc'),'initWithFrame:',...frame([0,0,320,480]));
    const view = await x.send(await x.send(app.viewClass,'alloc'),'initWithFrame:',...frame([0,0,320,480]));
    await x.send(app.window,'addSubview:',view);
    return 1;
  }, new Map(), {}, {graphics: () => ({canvas:screen}), signal:stop.signal});
  const delegate = x.instance('LateDelegate', [['application:didFinishLaunchingWithOptions:',Guest.Launch],['applicationDidBecomeActive:',Guest.Active]]);
  app.viewClass = x.instance('LateView', [['touchesBegan:withEvent:',Guest.Began]], [], x.cls('UIView'));
  x.install({'__objc_classlist':[delegate,app.viewClass]});
  const name = await x.send(x.cls('NSString'),'stringWithUTF8String:',x.heap.string('LateDelegate'));
  const running = x.f('_UIApplicationMain',1,0,0,name).catch(error => { if (!stop.signal.aborted) throw error; });
  const settle = () => Promise.race([running, new Promise(resolve => setTimeout(resolve, 80))]);
  t.onTestFinished(async () => { stop.abort(); await running; });
  await settle();
  screen.touch('pointerdown', 100, 100);
  screen.touch('pointerup', 100, 100);
  await settle();
  assert.equal(app.began, 1);
});
