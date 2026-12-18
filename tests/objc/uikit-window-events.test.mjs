import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {gestureApp} from './touch-app.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const frame = values => values.map(floatBits);

test('making a window key resigns the previous one and posts the notifications', async t => {
  const calls = [], notes = [];
  const x = await fixture(t, async (pc, args) => {
    if (pc === 0x7000) calls.push(['become', args[0]]);
    if (pc === 0x7010) calls.push(['resign', args[0]]);
    if (pc === 0x7020) notes.push(await guestValues(x).text(await x.send(args[2],'name')));
    return 0;
  });
  const keyed = x.instance('KeyedWindow', [['becomeKeyWindow',0x7000],['resignKeyWindow',0x7010]], [], x.cls('UIWindow'));
  const observer = x.instance('Observer', [['seen:',0x7020]]);
  x.install({'__objc_classlist':[keyed, observer]});
  const v = guestValues(x), watcher = await x.send(observer,'new');
  const center = await x.send(x.cls('NSNotificationCenter'),'defaultCenter');
  for (const name of ['UIWindowDidBecomeKeyNotification','UIWindowDidResignKeyNotification','UIWindowDidBecomeVisibleNotification'])
    await x.send(center,'addObserver:selector:name:object:',watcher,x.sel('seen:'),await v.str(name),0);
  const make = async () => x.send(await x.send(keyed,'alloc'),'initWithFrame:',...frame([0,0,320,480]));
  const first = await make(), second = await make();
  assert.equal(await x.send(first,'isKeyWindow'), 0);
  await x.send(first,'makeKeyAndVisible');
  await x.send(second,'makeKeyAndVisible');
  assert.deepEqual(calls, [['become',first],['resign',first],['become',second]]);
  assert.equal(await x.send(first,'isKeyWindow'), 0);
  assert.equal(await x.send(second,'isKeyWindow'), 1);
  assert.deepEqual(notes, ['UIWindowDidBecomeKeyNotification','UIWindowDidBecomeVisibleNotification','UIWindowDidResignKeyNotification','UIWindowDidBecomeKeyNotification','UIWindowDidBecomeVisibleNotification']);
});

test('points convert between windows by their origins', async t => {
  const x = await fixture(t);
  const make = async origin => x.send(await x.send(x.cls('UIWindow'),'alloc'),'initWithFrame:',...frame([...origin,100,100]));
  const first = await make([10,20]), second = await make([30,50]);
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, first, x.sel('convertPoint:toWindow:'), ...frame([5,5]), second);
  assert.deepEqual([floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))], [-15,-25]);
  await x.f('_objc_msgSend_stret', at, first, x.sel('convertPoint:fromWindow:'), ...frame([5,5]), second);
  assert.deepEqual([floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))], [25,35]);
});

test('a window that overrides sendEvent: decides whether its view receives the touches', async t => {
  const events = [];
  const app = await gestureApp(t, async () => {}, {swallowEvents:true});
  app.onSendEvent = async event => {
    const touches = await app.x.send(event,'allTouches');
    events.push([await app.x.send(event,'type'), await app.x.send(touches,'count')]);
  };
  await app.down(100, 100);
  await app.up(100, 100);
  assert.deepEqual(events, [[0,1],[0,1]]);
  assert.deepEqual(app.log, []);
});

test('an action sent to nil goes to the first responder and up the chain', async t => {
  const calls = [];
  const app = await gestureApp(t), {x} = app;
  app.pokes = calls;
  const responder = x.instance('Chain', [['canBecomeFirstResponder',0x7100],['poke:',0x7110]], [], x.cls('UIView'));
  x.install({'__objc_classlist':[responder]});
  const child = await x.send(await x.send(responder,'alloc'),'initWithFrame:',...frame([0,0,10,10]));
  const application = await x.send(x.cls('UIApplication'),'sharedApplication');
  assert.ok(application);
  assert.equal(await x.send(child,'becomeFirstResponder'), 1);
  assert.equal(await x.send(application,'sendAction:to:from:forEvent:',x.sel('poke:'),0,child,0), 1);
  assert.deepEqual(calls, [child]);
  assert.equal(await x.send(application,'sendAction:to:from:forEvent:',x.sel('missing:'),0,child,0), 0);
  assert.equal(await x.send(child,'canPerformAction:withSender:',x.sel('poke:'),0), 1);
  assert.equal(await x.send(child,'canPerformAction:withSender:',x.sel('copy:'),0), 0);
  assert.equal(await x.send(application,'sendAction:to:from:forEvent:',x.sel('copy:'),0,child,0), 0);
  assert.equal(await x.send(child,'respondsToSelector:',x.sel('paste:')), 0);
  await x.send(child,'motionBegan:withEvent:',1,0);
  assert.equal(await x.send(child,'targetForAction:withSender:',x.sel('poke:'),0), child);
});
