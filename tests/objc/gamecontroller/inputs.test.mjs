import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {controllerApp, press, toFloat} from './fixture.mjs';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);
/** An app with one controller. */
async function played(t, options) {
  const app = await controllerApp(t), pad = app.gamepads.connect(0, options);
  await app.frames(1);
  const [controller] = await app.controllers();
  return {app, pad, controller, extended: await app.send(controller, 'extendedGamepad'), standard: await app.send(controller, 'gamepad')};
}
const BUTTONS = {buttonA: 0, buttonB: 1, buttonX: 2, buttonY: 3, leftShoulder: 4, rightShoulder: 5, leftTrigger: 6, rightTrigger: 7};

test('every button of the standard layout has its place in both profiles', async t => {
  const {app, pad, controller, extended, standard} = await played(t);
  const names = Object.keys(BUTTONS), held = async (profile, list) => {
    const result = [];
    for (const name of list) if (await app.get(profile, name, 'isPressed')) result.push(name);
    return result;
  };
  for (const [name, index] of Object.entries(BUTTONS)) {
    press(pad, index);
    await app.frames(1);
    assert.deepEqual(await held(extended, names), [name]);
    assert.deepEqual(await held(standard, names.slice(0, 6)), name.endsWith('Trigger') ? [] : [name]);
    near(await app.float(await app.send(extended, name), 'value'), 1);
    press(pad, index, 0);
  }
  assert.equal(await app.send(extended, 'controller'), controller);
  assert.equal(await app.send(controller, 'extendedGamepad'), extended);
  const button = await app.send(extended, 'buttonA');
  assert.equal(await app.send(extended, 'buttonA'), button);
  assert.notEqual(await app.send(standard, 'buttonA'), button);
  assert.equal(await app.send(button, 'isAnalog'), 1);
  assert.equal(await app.send(button, 'collection'), 0);
  assert.equal(await app.send(standard, 'respondsToSelector:', app.sel('leftTrigger')), 0);
});

test('the d-pad and sticks give axes with up as positive and buttons for each direction', async t => {
  const {app, pad, extended, standard} = await played(t);
  const read = async self => {
    const values = {};
    for (const name of ['xAxis', 'yAxis', 'up', 'down', 'left', 'right']) values[name] = await app.float(await app.send(self, name), 'value');
    return values;
  };
  const rest = {xAxis: 0, yAxis: 0, up: 0, down: 0, left: 0, right: 0};
  const dpad = await app.send(extended, 'dpad');
  for (const [index, expected] of [[12, {yAxis: 1, up: 1}], [13, {yAxis: -1, down: 1}], [14, {xAxis: -1, left: 1}], [15, {xAxis: 1, right: 1}]]) {
    press(pad, index);
    await app.frames(1);
    assert.deepEqual(await read(dpad), {...rest, ...expected});
    assert.deepEqual(await read(await app.send(standard, 'dpad')), {...rest, ...expected});
    press(pad, index, 0);
  }
  pad.axes = [1, -1, -1, 1];
  await app.frames(1);
  assert.deepEqual(await read(await app.send(extended, 'leftThumbstick')), {...rest, xAxis: 1, yAxis: 1, right: 1, up: 1});
  assert.deepEqual(await read(await app.send(extended, 'rightThumbstick')), {...rest, xAxis: -1, yAxis: -1, left: 1, down: 1});
  assert.equal(await app.get(extended, 'leftThumbstick', 'up', 'isPressed'), 1);
  assert.equal(await app.get(extended, 'leftThumbstick', 'xAxis', 'collection'), await app.send(extended, 'leftThumbstick'));
});

test('noise around the centre is still, and small movements beyond it remain', async t => {
  const {app, pad, extended} = await played(t);
  const x = await app.get(extended, 'leftThumbstick', 'xAxis'), trigger = await app.send(extended, 'leftTrigger');
  for (const [raw, value] of [[0.09, 0], [-0.1, 0], [0.55, 0.5], [-0.55, -0.5], [0.19, 0.1], [1.2, 1], [NaN, 0]]) {
    pad.axes[0] = raw;
    await app.frames(1);
    near(await app.float(x, 'value'), value);
  }
  for (const [raw, value] of [[0.08, 0], [0.3, 0.3], [0.08, 0.08], [0.02, 0], [0.08, 0], [1.5, 1]]) {
    press(pad, 6, raw);
    await app.frames(1);
    near(await app.float(trigger, 'value'), value);
    assert.equal(await app.send(trigger, 'isPressed'), Number(value > 0));
    assert.equal(await app.send(trigger, 'isTouched'), Number(value > 0));
  }
  pad.buttons[0] = {pressed: true, touched: true, value: 0};
  await app.frames(1);
  near(await app.float(await app.send(extended, 'buttonA'), 'value'), 1);
});

test('handlers run for the input, its pad and the profile, after every value is in place', async t => {
  const {app, pad, extended} = await played(t), log = [];
  const set = async (self, handler, run) => app.send(self, handler, app.block(run));
  const stick = await app.send(extended, 'leftThumbstick'), [x, up, down, button] = [await app.send(stick, 'xAxis'), await app.send(stick, 'up'), await app.send(stick, 'down'), await app.send(extended, 'buttonY')];
  await set(x, 'setValueChangedHandler:', async (self, value) => { log.push(['x', self === x, toFloat(value), await app.send(button, 'isPressed')]); });
  await set(up, 'setValueChangedHandler:', (self, value, pressed) => { log.push(['up', self === up, toFloat(value), pressed]); });
  await set(up, 'setPressedChangedHandler:', (self, value, pressed) => { log.push(['up pressed', self === up, toFloat(value), pressed]); });
  await set(down, 'setValueChangedHandler:', () => { log.push(['down']); });
  await set(stick, 'setValueChangedHandler:', (self, xValue, yValue) => { log.push(['stick', self === stick, toFloat(xValue), toFloat(yValue)]); });
  await set(button, 'setValueChangedHandler:', (self, value, pressed) => { log.push(['Y', self === button, toFloat(value), pressed]); });
  await set(extended, 'setValueChangedHandler:', (self, element) => { log.push(['profile', self === extended, element === stick ? 'stick' : element === button ? 'Y' : element]); });
  pad.axes = [1, -1, 0, 0];
  press(pad, 3);
  await app.frames(2);
  assert.deepEqual(log, [
    ['Y', true, 1, 1], ['profile', true, 'Y'],
    ['x', true, 1, 1], ['up', true, 1, 1], ['up pressed', true, 1, 1], ['stick', true, 1, 1], ['profile', true, 'stick'],
  ]);
  log.length = 0;
  await app.frames(3);
  assert.deepEqual(log, [], 'nothing is told without a change');
  pad.axes = [1, -0.55, 0, 0];
  await app.frames(2);
  assert.deepEqual(log, [['up', true, 0.5, 1], ['stick', true, 1, 0.5], ['profile', true, 'stick']], 'still pressed');
});

test('a handler can be read back, replace itself and go away', async t => {
  const {app, pad, extended} = await played(t), log = [], button = await app.send(extended, 'buttonA');
  const second = app.block(() => { log.push('second'); });
  const first = app.block(async () => { await app.send(button, 'setValueChangedHandler:', second); log.push(['first', app.copies.get(app.copyOf(first))]); });
  await app.send(button, 'setValueChangedHandler:', first);
  assert.notEqual(app.copyOf(first), first);
  assert.equal(await app.send(button, 'valueChangedHandler'), app.copyOf(first));
  press(pad, 0);
  await app.frames(2);
  press(pad, 0, 0);
  await app.frames(2);
  assert.deepEqual(log, [['first', 1], 'second'], 'the running block is kept');
  await app.send(button, 'setValueChangedHandler:', 0);
  press(pad, 0);
  await app.frames(2);
  assert.equal(log.length, 2);
  assert.deepEqual([...app.copies.values()], [0, 0]);
});

test('Start calls the pause handler once for each press', async t => {
  const {app, pad, controller} = await played(t), calls = [];
  const handler = app.block(self => { calls.push(self); });
  await app.send(controller, 'setControllerPausedHandler:', handler);
  assert.equal(await app.send(controller, 'controllerPausedHandler'), app.copyOf(handler));
  for (const value of [1, 0, 1]) { press(pad, 9, value); await app.frames(3); }
  assert.deepEqual(calls, [controller, controller]);
  press(pad, 8);
  press(pad, 16);
  await app.frames(2);
  assert.equal(calls.length, 2, 'other buttons do not pause');
});

test('Start held since before the connection is no press, but shows as held elsewhere', async t => {
  const calls = [], app = await controllerApp(t, {noted: async (app, _, controller) => {
    await app.send(controller, 'setControllerPausedHandler:', app.block(() => { calls.push('pause'); }));
  }});
  const pad = app.gamepads.add(0);
  press(pad, 9);
  press(pad, 0);
  app.gamepads.connect(0, {}, pad);
  await app.frames(3);
  assert.deepEqual([app.events, calls], [['connect'], []]);
  assert.equal(await app.get((await app.controllers())[0], 'gamepad', 'buttonA', 'isPressed'), 1);
  for (const value of [0, 1]) { press(pad, 9, value); await app.frames(2); }
  assert.deepEqual(calls, ['pause']);
});

test('a controller without sticks has only the simple profile', async t => {
  const {app, pad, extended, standard} = await played(t, {axes: 2});
  assert.equal(extended, 0);
  press(pad, 0);
  await app.frames(1);
  assert.equal(await app.get(standard, 'buttonA', 'isPressed'), 1);
});

test('elements outlive their controller and everything is freed in the end', async t => {
  const {app, controller, extended} = await played(t);
  const stick = await app.send(extended, 'rightThumbstick'), x = await app.send(stick, 'xAxis'), handler = app.block(() => {});
  await app.send(x, 'retain');
  await app.send(x, 'setValueChangedHandler:', handler);
  await app.send(extended, 'setValueChangedHandler:', handler);
  await app.send(controller, 'setControllerPausedHandler:', handler);
  app.gamepads.disconnect(0);
  await app.frames(3);
  assert.deepEqual([controller, extended, stick, x].map(pointer => app.heap.live.has(pointer)), [false, false, false, true]);
  assert.equal(await app.send(x, 'collection'), 0);
  assert.equal(await app.send(x, 'value'), 0);
  await app.send(x, 'release');
  assert.equal(app.heap.live.has(x), false);
  assert.deepEqual([...app.copies.values()], [0, 0, 0]);
});
