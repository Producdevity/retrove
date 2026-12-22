import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {controllerApp, press, toFloat} from './fixture.mjs';

const FIELDS = ['dpadX', 'dpadY', 'buttonA', 'buttonB', 'buttonX', 'buttonY', 'leftShoulder', 'rightShoulder', 'leftThumbstickX', 'leftThumbstickY', 'rightThumbstickX', 'rightThumbstickY', 'leftTrigger', 'rightTrigger'];
/** Apple's structure: a 16-bit version and size, then floats. */
function structure(values, {version = 0x100, size = 4 + values.length * 4, extra = 0} = {}) {
  const bytes = new Uint8Array(4 + values.length * 4 + extra), view = new DataView(bytes.buffer);
  view.setUint16(0, version, true);
  view.setUint16(2, size, true);
  values.forEach((value, index) => view.setFloat32(4 + index * 4, value, true));
  return bytes;
}
const VALUES = [-1, 0.5, 1, 0, 0.25, 0, 0.75, 0, -0.5, 1, 0.125, -1, 0.5, 1];
const KINDS = [['GCGamepadSnapshot', 'GCGamepadSnapShotDataV100', 8, 36], ['GCExtendedGamepadSnapshot', 'GCExtendedGamepadSnapShotDataV100', 14, 60]];
async function setup(t) {
  const app = await controllerApp(t);
  const data = async bytes => { const at = app.heap.zero(bytes.length); app.cpu.write(at, bytes); return app.send(app.cls('NSData'), 'dataWithBytes:length:', at, bytes.length); };
  const contents = async pointer => app.bytes(await app.send(pointer, 'bytes'), await app.send(pointer, 'length')).slice();
  return {app, data, contents};
}

test('a saved snapshot keeps the values of its moment and has the bytes of Apple\'s structure', async t => {
  const {app, contents} = await setup(t), pad = app.gamepads.connect(0);
  pad.axes = [1, -1, -1, 1];
  for (const index of [0, 7, 14]) press(pad, index);
  press(pad, 6, 0.5);
  await app.frames(2);
  const [controller] = await app.controllers(), extended = await app.send(controller, 'extendedGamepad');
  const snapshot = await app.send(extended, 'saveSnapshot');
  await app.send(snapshot, 'retain');
  assert.equal(await app.send(snapshot, 'isKindOfClass:', app.cls('GCExtendedGamepadSnapshot')), 1);
  assert.equal(await app.send(snapshot, 'isKindOfClass:', app.cls('GCExtendedGamepad')), 1);
  assert.equal(await app.send(snapshot, 'controller'), controller);
  const expected = structure([-1, 0, 1, 0, 0, 0, 0, 0, 1, 1, -1, -1, 0.5, 1]);
  assert.equal(expected.length, 60);
  assert.deepEqual(await contents(await app.send(snapshot, 'snapshotData')), expected);
  const simple = await app.send(await app.send(controller, 'gamepad'), 'saveSnapshot');
  assert.deepEqual(await contents(await app.send(simple, 'snapshotData')), structure([-1, 0, 1, 0, 0, 0, 0, 0]));
  press(pad, 0, 0);
  await app.frames(2);
  assert.equal(await app.get(extended, 'buttonA', 'isPressed'), 0);
  assert.equal(await app.get(snapshot, 'buttonA', 'isPressed'), 1);
  app.gamepads.disconnect(0);
  await app.frames(2);
  assert.equal(await app.send(snapshot, 'controller'), 0);
  assert.equal(await app.get(snapshot, 'buttonA', 'isPressed'), 1);
});

test('snapshots are made from data, with or without a controller', async t => {
  const {app, data, contents} = await setup(t);
  app.gamepads.connect(0);
  await app.frames(1);
  const [controller] = await app.controllers();
  for (const [name, , count] of KINDS) {
    const bytes = structure(VALUES.slice(0, count)), snapshot = await app.make(name, 'initWithSnapshotData:', await data(bytes));
    assert.equal(await app.send(snapshot, 'controller'), 0);
    assert.equal(await app.float(await app.get(snapshot, 'dpad', 'xAxis'), 'value'), -1);
    assert.equal(await app.float(await app.get(snapshot, 'dpad', 'left'), 'value'), 1);
    assert.equal(await app.float(await app.get(snapshot, 'buttonX'), 'value'), 0.25);
    assert.deepEqual(await contents(await app.send(snapshot, 'snapshotData')), bytes);
    const owned = await app.make(name, 'initWithController:snapshotData:', controller, await data(bytes));
    assert.equal(await app.send(owned, 'controller'), controller);
    const again = await app.send(owned, 'saveSnapshot');
    assert.deepEqual(await contents(await app.send(again, 'snapshotData')), bytes);
    for (const wrong of [structure(VALUES.slice(0, count), {version: 0x200}), structure(VALUES.slice(0, count - 1)), new Uint8Array(1)]) {
      const empty = await app.make(name, 'initWithSnapshotData:', await data(wrong));
      assert.deepEqual(await contents(await app.send(empty, 'snapshotData')), structure(Array(count).fill(0)));
    }
    assert.equal(await app.float(await app.get(await app.make(name, 'init'), 'buttonA'), 'value'), 0);
  }
});

test('new data moves the elements of a snapshot and calls their handlers', async t => {
  const {app, data} = await setup(t), log = [];
  const snapshot = await app.make('GCExtendedGamepadSnapshot', 'initWithSnapshotData:', await data(structure(Array(14).fill(0))));
  const trigger = await app.send(snapshot, 'rightTrigger');
  await app.send(trigger, 'setValueChangedHandler:', app.block((_, value, pressed) => { log.push(['trigger', toFloat(value), pressed]); }));
  await app.send(snapshot, 'setValueChangedHandler:', app.block((self, element) => { log.push(['profile', self === snapshot, element === trigger]); }));
  const bytes = structure([...Array(13).fill(0), 0.5]);
  await app.send(snapshot, 'setSnapshotData:', await data(bytes));
  assert.deepEqual(log, [['trigger', 0.5, 1], ['profile', true, true]]);
  await app.send(snapshot, 'setSnapshotData:', await data(bytes));
  await app.send(snapshot, 'setSnapshotData:', 0);
  assert.equal(log.length, 2);
  await app.send(snapshot, 'setSnapshotData:', await data(structure(Array(14).fill(7))));
  assert.equal(await app.float(trigger, 'value'), 1, 'values stay in their range');
  await app.send(snapshot, 'setSnapshotData:', await data(structure(Array(14).fill(-7))));
  const values = [];
  for (const path of [['dpad', 'xAxis'], ['dpad', 'yAxis'], ['leftThumbstick', 'yAxis'], ['rightThumbstick', 'xAxis'], ['buttonA'], ['rightShoulder'], ['leftTrigger'], ['rightTrigger']])
    values.push(await app.float(await app.get(snapshot, ...path), 'value'));
  assert.deepEqual(values, [-1, -1, -1, -1, 0, 0, 0, 0]);
});

test('the C functions convert between structures and data', async t => {
  const {app, data, contents} = await setup(t);
  assert.equal(FIELDS.length, VALUES.length);
  for (const [, name, count, size] of KINDS) {
    const bytes = structure(VALUES.slice(0, count)), at = app.heap.zero(size + 4);
    assert.equal(bytes.length, size);
    const fill = (target, source) => app.f(`_${name}FromNSData`, target, source), create = source => app.f(`_NSDataFrom${name}`, source);
    assert.equal(fill(at, await data(structure(VALUES.slice(0, count), {size: size + 8, extra: 8}))), 1, 'later data may be longer');
    assert.deepEqual(app.bytes(at + 4, size - 4), bytes.slice(4));
    assert.equal(app.read(at + size), 0, 'nothing beyond the structure is written');
    app.cpu.write(at, bytes);
    assert.deepEqual(await contents(create(at)), bytes);
    app.write(at, 0);
    assert.deepEqual(await contents(create(at)), bytes, 'an unset version and size are filled in');
    assert.equal(create(0), 0);
    assert.equal(fill(at, 0), 0);
    assert.equal(fill(0, await data(bytes)), 0);
    app.write(at + 4, 0x1234);
    assert.equal(fill(at, await data(bytes.slice(0, -1))), 0);
    assert.equal(app.read(at + 4), 0x1234, 'the structure is left alone');
  }
});
