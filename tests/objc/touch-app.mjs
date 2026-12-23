import {fixture} from './fixture.mjs';
import {floatBits} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {Launch:0x7000, Action:0x7010, Began:0x7020, Moved:0x7030, Ended:0x7040, Cancelled:0x7050, Simultaneous:0x7060, SendEvent:0x7070, ShouldBegin:0x7080};
export const SETTLE = 80;

/** A canvas of 320x480 points that touches can be sent to. */
export function canvas() {
  const target = new EventTarget();
  return Object.assign(target, {
    style: {},
    getBoundingClientRect: () => ({left:0, top:0, width:320, height:480}),
    touch(type, x, y, pointerId = 1) {
      const event = new Event(type, {cancelable:true});
      target.dispatchEvent(Object.assign(event, {pointerId, pointerType:'touch', clientX:x, clientY:y, buttons:1, button:0}));
    },
  });
}

/**
 * Runs an app with a 280x440 view inset by 20 points in a 320x480 window. `configure` adds the
 * recognizers; `app.log` collects 'action:<recognizer>' and the view's touch callbacks.
 */
export async function gestureApp(t, configure = async () => {}, options = {}) {
  const log = [], stop = new AbortController(), screen = canvas(), app = {log, actions:[]};
  const names = new Map([[Guest.Began,'began'],[Guest.Moved,'moved'],[Guest.Ended,'ended'],[Guest.Cancelled,'cancelled']]);
  const x = await fixture(t, async (pc, args) => {
    if (pc === 0x7100) return 1;
    if (pc === 0x7110) { app.pokes?.push(args[0]); return 0; }
    if (pc === Guest.SendEvent) { await app.onSendEvent?.(args[2]); return 0; }
    if (pc === Guest.ShouldBegin) return app.shouldBegin?.(args[2]) ?? 1;
    if (pc === Guest.Simultaneous) return app.simultaneous ? 1 : 0;
    if (pc === Guest.Action) { await app.onAction?.(args[2]); log.push(['action', args[2]]); return 0; }
    if (names.has(pc)) { log.push([names.get(pc)]); return 0; }
    const frame = values => values.map(floatBits);
    app.window = await x.send(await x.send(app.windowClass ?? x.cls('UIWindow'),'alloc'),'initWithFrame:',...frame([0,0,320,480]));
    app.view = await x.send(await x.send(app.viewClass,'alloc'),'initWithFrame:',...frame([20,20,280,440]));
    await x.send(app.window,'addSubview:',app.view);
    await configure(x, app, args[0]);
    await x.send(app.window,'makeKeyAndVisible');
    return 1;
  }, new Map(), {}, {graphics: () => ({canvas:screen}), signal:stop.signal});
  const delegate = x.instance('GestureDelegate', [['application:didFinishLaunchingWithOptions:',Guest.Launch],['act:',Guest.Action],['gestureRecognizerShouldBegin:',Guest.ShouldBegin],['gestureRecognizer:shouldRecognizeSimultaneouslyWithGestureRecognizer:',Guest.Simultaneous]]);
  app.viewClass = x.instance('GestureView', [['touchesBegan:withEvent:',Guest.Began],['touchesMoved:withEvent:',Guest.Moved],['touchesEnded:withEvent:',Guest.Ended],['touchesCancelled:withEvent:',Guest.Cancelled]], [], x.cls('UIView'));
  const classes = [delegate, app.viewClass];
  if (options.swallowEvents) classes.push(app.windowClass = x.instance('GestureWindow', [['sendEvent:',Guest.SendEvent]], [], x.cls('UIWindow')));
  x.install({'__objc_classlist':classes});
  const name = await x.send(x.cls('NSString'),'stringWithUTF8String:',x.heap.string('GestureDelegate'));
  const running = x.f('_UIApplicationMain',1,0,0,name).catch(error => { if (!stop.signal.aborted) throw error; });
  const settle = (ms = SETTLE) => Promise.race([running, new Promise(resolve => setTimeout(resolve, ms))]);
  t.onTestFinished(async () => { stop.abort(); await running; });
  await settle();
  const move = async (type, x0, y0, id) => { screen.touch(type, x0, y0, id); await settle(); };
  return Object.assign(app, {x, screen, settle, down:(px, py, id) => move('pointerdown', px, py, id), move:(px, py, id) => move('pointermove', px, py, id), up:(px, py, id) => move('pointerup', px, py, id), delegate, action:(target) => x.sel('act:')});
}
