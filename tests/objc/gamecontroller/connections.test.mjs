import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {ApplicationClosing} from '../../../src/runtime/ios/uikit/application/closing.ts';
import {browser, controllerApp, press} from './fixture.mjs';

const doubleWords = value => [...new Uint32Array(new Float64Array([value]).buffer)];

test('without a controller the list is empty and the browser is not read each frame', async t => {
  const app = await controllerApp(t);
  assert.deepEqual(await app.controllers(), []);
  const {reads} = app.gamepads.counts;
  assert.equal(reads, 1, 'once at launch');
  await app.frames(10);
  assert.equal(app.gamepads.counts.reads, reads);
  assert.deepEqual(app.events, []);
});

test('a browser without the Gamepad API, or that refuses it, has no controllers', async t => {
  const app = await controllerApp(t, {gamepads: browser({api: false})});
  assert.deepEqual(await app.controllers(), []);
  const refused = browser();
  refused.page.navigator.getGamepads = () => { throw new DOMException('no', 'SecurityError'); };
  assert.deepEqual(await (await controllerApp(t, {gamepads: refused})).controllers(), []);
});

test('controllers that are there before the game are announced once it runs', async t => {
  const gamepads = browser(), launch = [], listed = [];
  gamepads.add(0);
  gamepads.add(2);
  const app = await controllerApp(t, {
    gamepads, launch: async app => { launch.push(...await app.controllers()); },
    noted: async app => { listed.push((await app.controllers()).length); },
  });
  assert.deepEqual(launch, [], 'the list is empty during launch');
  assert.deepEqual(app.events, ['connect', 'connect']);
  assert.deepEqual(listed, [2, 2], 'the list is complete at the first notification');
  await app.frames(5);
  assert.equal(app.events.length, 2);
});

test('a controller connects on its first button press and is read once a frame from then on', async t => {
  let noted = 0;
  const app = await controllerApp(t, {noted: async (_, kind, controller) => { noted = controller; }});
  app.gamepads.connect(0);
  await app.frames(2);
  assert.deepEqual(await app.controllers(), [noted]);
  assert.equal(await app.send(noted, 'isKindOfClass:', app.cls('GCController')), 1);
  assert.equal(await app.send(noted, 'isAttachedToDevice'), 0);
  assert.equal(await app.send(noted, 'playerIndex'), -1);
  await app.send(noted, 'setPlayerIndex:', 2);
  assert.equal(await app.send(noted, 'playerIndex'), 2);
  await app.send(noted, 'setPlayerIndex:', -7);
  assert.equal(await app.send(noted, 'playerIndex'), -1);
  const link = await app.send(app.cls('CADisplayLink'), 'displayLinkWithTarget:selector:', noted, app.sel('playerIndex'));
  await app.send(link, 'addToRunLoop:forMode:', await app.send(app.cls('NSRunLoop'), 'mainRunLoop'), await app.str('kCFRunLoopDefaultMode'));
  const timeout = vi.spyOn(globalThis, 'setTimeout');
  const before = app.gamepads.counts.reads;
  await app.frames(10);
  const frames = timeout.mock.calls.length - 1;
  timeout.mockRestore();
  const reads = app.gamepads.counts.reads - before;
  assert.ok(reads >= 5 && Math.abs(reads - frames) <= 1, `${reads} reads in ${frames} frames`);
});

test('a controller that goes lets go of its buttons, then tells the game, and stays usable', async t => {
  let first = 0;
  const app = await controllerApp(t, {noted: async (app, kind, controller) => {
    if (kind === 'connect') first ||= await app.send(controller, 'retain');
    else { assert.equal(controller, first); assert.deepEqual(await app.controllers(), []); }
  }});
  const pad = app.gamepads.connect(0);
  await app.frames(1);
  const button = await app.get(first, 'extendedGamepad', 'buttonA');
  await app.send(button, 'setValueChangedHandler:', app.block((_, value, pressed) => { app.events.push(pressed ? 'down' : 'up'); }));
  press(pad, 0);
  await app.frames(2);
  app.gamepads.disconnect(0);
  await app.frames(2);
  assert.deepEqual(app.events, ['connect', 'down', 'up', 'disconnect']);
  assert.equal(await app.send(button, 'isPressed'), 0);
  const {reads} = app.gamepads.counts;
  await app.frames(5);
  assert.equal(app.gamepads.counts.reads, reads, 'nothing is read without a controller');
  app.gamepads.connect(0);
  await app.frames(2);
  const [second] = await app.controllers();
  assert.notEqual(second, first);
  assert.equal(app.events.at(-1), 'connect');
});

test('controllers have values of their own, and the others stay when one goes', async t => {
  const app = await controllerApp(t);
  const pads = [0, 1, 2].map(index => app.gamepads.connect(index));
  await app.frames(1);
  const all = await app.controllers();
  press(pads[1], 0);
  await app.frames(2);
  const pressed = () => Promise.all(all.map(controller => app.get(controller, 'gamepad', 'buttonA', 'isPressed')));
  assert.deepEqual(await pressed(), [0, 1, 0]);
  await app.send(all[0], 'retain');
  app.gamepads.disconnect(0);
  await app.frames(2);
  assert.deepEqual(await app.controllers(), all.slice(1));
  assert.deepEqual(await pressed(), [0, 1, 0]);
});

test('quick changes between frames are told in order, and a controller that only passed by is not told', async t => {
  const app = await controllerApp(t);
  app.gamepads.connect(0);
  app.gamepads.disconnect(0);
  await app.frames(2);
  assert.deepEqual(app.events, []);
  app.gamepads.connect(0);
  await app.frames(2);
  const [old] = await app.controllers();
  await app.send(old, 'retain');
  app.gamepads.disconnect(0);
  app.gamepads.connect(0);
  await app.frames(2);
  assert.deepEqual(app.events, ['connect', 'disconnect', 'connect']);
  assert.notEqual((await app.controllers())[0], old);
  app.gamepads.connect(0, {id: 'Another'});
  await app.frames(2);
  assert.deepEqual(app.events.slice(3), ['disconnect', 'connect'], 'another controller in the same place');
});

test('a controller without the standard layout is left out', async t => {
  const app = await controllerApp(t);
  const pad = app.gamepads.connect(0, {mapping: '', id: 'Old Stick'});
  press(pad, 0);
  await app.frames(3);
  assert.deepEqual(await app.controllers(), []);
  assert.deepEqual(app.events, []);
  assert.deepEqual(app.diagnostics.filter(([, area]) => area === 'input'), [['warn', 'input', 'A controller has no standard button layout', {id: 'Old Stick'}]]);
  app.gamepads.disconnect(0);
  await app.frames(2);
  assert.deepEqual(app.events, []);
});

test('a game that runs its own loop gets its controller there', async t => {
  let seen = [], reads = 0, turns = 0;
  const app = await controllerApp(t, {
    launch: async app => { await app.send(app.key, 'performSelector:withObject:afterDelay:', app.sel('play:'), 0, ...doubleWords(0)); },
    play: async app => {
      const mode = await app.str('kCFRunLoopDefaultMode'), pad = app.gamepads.connect(0), started = performance.now();
      press(pad, 0);
      while (performance.now() - started < 150) { turns++; await app.f('_CFRunLoopRunInMode', mode, ...doubleWords(0.002), 0); }
      reads = app.gamepads.counts.reads;
      seen = await Promise.all((await app.controllers()).map(controller => app.get(controller, 'gamepad', 'buttonA', 'isPressed')));
    },
  });
  await app.frames(12);
  assert.deepEqual(seen, [1]);
  assert.deepEqual(app.events, ['connect']);
  assert.ok(reads >= 4 && reads <= 12 && turns > reads, `${reads} reads in ${turns} turns`);
});

test('a hidden page reads nothing and catches up when it is shown', async t => {
  const app = await controllerApp(t);
  const pad = app.gamepads.connect(0);
  await app.frames(1);
  const button = await app.get((await app.controllers())[0], 'gamepad', 'buttonB');
  press(pad, 1);
  await app.frames(2);
  assert.equal(await app.send(button, 'isPressed'), 1);
  await app.show(false);
  const {reads} = app.gamepads.counts;
  press(pad, 1, 0);
  app.gamepads.add(1);
  app.gamepads.connect(3);
  await app.frames(5);
  assert.equal(app.gamepads.counts.reads, reads);
  assert.equal(app.events.length, 1, 'nothing is told while hidden');
  await app.show(true);
  assert.equal(await app.send(button, 'isPressed'), 0);
  assert.equal((await app.controllers()).length, 3, 'also one whose event never came');
  assert.deepEqual(app.events, ['connect', 'connect', 'connect']);
});

test('closing the game stops the listeners and the reads', async t => {
  const closing = new ApplicationClosing();
  const app = await controllerApp(t, {options: {closing}});
  app.gamepads.connect(0);
  await app.frames(2);
  assert.equal(app.gamepads.counts.listeners, 2);
  await closing.request();
  app.stop.abort();
  await app.running;
  assert.equal(app.gamepads.counts.listeners, 0);
  const {reads} = app.gamepads.counts;
  app.gamepads.connect(1);
  await new Promise(resolve => { setTimeout(resolve, 60); });
  assert.equal(app.gamepads.counts.reads, reads);
  assert.deepEqual(await app.controllers(), []);
});

test('touches still arrive next to a controller', async t => {
  const app = await controllerApp(t), pad = app.gamepads.connect(0);
  press(pad, 0);
  await app.frames(1);
  app.screen.dispatchEvent(Object.assign(new Event('pointerdown', {cancelable: true}), {pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 50, buttons: 1, button: 0}));
  await app.frames(3);
  assert.deepEqual(app.events, ['connect', 'touch']);
  assert.equal(await app.get((await app.controllers())[0], 'gamepad', 'buttonA', 'isPressed'), 1);
});

test('wireless discovery ends on request or by itself and calls the last handler once', async t => {
  const app = await controllerApp(t), done = [], cls = app.cls('GCController');
  const search = name => app.send(cls, 'startWirelessControllerDiscoveryWithCompletionHandler:', name && app.block(() => { done.push(name); }));
  await app.send(cls, 'stopWirelessControllerDiscovery');
  await search('first');
  await search('second');
  await app.frames(3);
  assert.deepEqual(done, [], 'the search goes on');
  app.gamepads.connect(0);
  await app.frames(2);
  assert.deepEqual(app.events, ['connect']);
  await app.send(cls, 'stopWirelessControllerDiscovery');
  assert.deepEqual(done, [], 'not from within the call');
  await app.frames(3);
  assert.deepEqual(done, ['second']);
  await search('third');
  const later = performance.now() + 10_001;
  const clock = vi.spyOn(performance, 'now').mockReturnValue(later);
  t.onTestFinished(() => clock.mockRestore());
  await app.frames(3);
  assert.deepEqual(done, ['second', 'third']);
  await search(0);
  await app.send(cls, 'stopWirelessControllerDiscovery');
  await app.frames(2);
  assert.deepEqual([...app.copies.values()], [0, 0, 0], 'every block is released');
});
