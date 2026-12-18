import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp} from './service-app.mjs';

const Style = {WhenIdle: 1, ASAP: 2, Now: 3};
const Coalesce = {None: 0, Name: 1, Sender: 2};

async function setup(t) {
  const x = await serviceApp(t, ['note:']);
  const center = await x.send(x.cls('NSNotificationCenter'), 'defaultCenter');
  await x.send(center, 'addObserver:selector:name:object:', x.state.observer, x.sel('note:'), 0, 0);
  const queue = await x.send(x.cls('NSNotificationQueue'), 'defaultQueue');
  const note = async (name, sender = 0) => x.send(x.cls('NSNotification'), 'notificationWithName:object:', await x.str(name), sender);
  const delivered = async () => Promise.all(x.calls.map(async ([, [, , n]]) => x.text(await x.send(n, 'name'))));
  return {...x, center, queue, note, delivered};
}

test('PostNow posts immediately and PostASAP waits for the next run loop turn', async t => {
  const x = await setup(t);
  await x.send(x.queue, 'enqueueNotification:postingStyle:', await x.note('now'), Style.Now);
  assert.deepEqual(await x.delivered(), ['now']);
  await x.send(x.queue, 'enqueueNotification:postingStyle:', await x.note('asap'), Style.ASAP);
  assert.deepEqual(await x.delivered(), ['now']);
  await x.turn();
  assert.deepEqual(await x.delivered(), ['now', 'asap']);
});

test('PostWhenIdle notifications arrive after ASAP ones', async t => {
  const x = await setup(t);
  await x.send(x.queue, 'enqueueNotification:postingStyle:', await x.note('idle'), Style.WhenIdle);
  await x.send(x.queue, 'enqueueNotification:postingStyle:', await x.note('asap'), Style.ASAP);
  await x.turn(); await x.turn();
  assert.deepEqual(await x.delivered(), ['asap', 'idle']);
});

test('coalescing on name and sender drops earlier queued notifications', async t => {
  const x = await setup(t), forModes = 0;
  const [a, b] = [x.heap.zero(4), x.heap.zero(4)];
  const post = async (name, sender, mask) => x.send(x.queue, 'enqueueNotification:postingStyle:coalesceMask:forModes:', await x.note(name, sender), Style.ASAP, mask, forModes);
  await post('one', a, Coalesce.Name);
  await post('one', b, Coalesce.Name);
  await post('solo', 0, Coalesce.Name);
  await post('two', a, Coalesce.Sender);
  await post('three', b, Coalesce.Sender);
  await post('four', a, Coalesce.None);
  await post('four', a, Coalesce.None);
  await x.turn();
  assert.deepEqual((await x.delivered()).sort(), ['four', 'four', 'solo', 'three', 'two']);
});

test('dequeueNotificationsMatching removes queued notifications before delivery', async t => {
  const x = await setup(t), sender = x.heap.zero(4);
  await x.send(x.queue, 'enqueueNotification:postingStyle:', await x.note('keep', 0), Style.ASAP);
  await x.send(x.queue, 'enqueueNotification:postingStyle:', await x.note('drop', sender), Style.ASAP);
  await x.send(x.queue, 'dequeueNotificationsMatching:coalesceMask:', await x.note('x', sender), Coalesce.Sender);
  await x.turn();
  assert.deepEqual(await x.delivered(), ['keep']);
});

test('notifications queued for other run loop modes stay queued', async t => {
  const x = await setup(t);
  const modes = await x.send(x.cls('NSArray'), 'arrayWithObject:', await x.str('CustomMode'));
  await x.send(x.queue, 'enqueueNotification:postingStyle:coalesceMask:forModes:', await x.note('later'), Style.ASAP, Coalesce.None, modes);
  await x.turn();
  assert.deepEqual(await x.delivered(), []);
});
