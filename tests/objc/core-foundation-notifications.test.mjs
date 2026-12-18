import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const CALLBACK = 0x42000300, OTHER = 0x42000310, OBSERVER = 0x1111, SECOND_OBSERVER = 0x2222;
async function setup(t) {
  const calls = [];
  const x = await fixture(t, (pc, args) => { calls.push([pc, ...args]); return 0; });
  return {...x, ...guestValues(x), calls};
}

test('CFNotificationCenterPostNotification delivers to local observers with name, object and user info', async t => {
  const x = await setup(t), center = await x.f('_CFNotificationCenterGetLocalCenter');
  assert.equal(await x.f('_CFGetTypeID', center), await x.f('_CFNotificationCenterGetTypeID'));
  const name = await x.str('GameDidFinish'), object = await x.str('sender');
  const info = await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', await x.number(7), await x.str('score'));
  await x.f('_CFNotificationCenterAddObserver', center, OBSERVER, CALLBACK, name, object, 0);
  await x.f('_CFNotificationCenterPostNotification', center, name, object, info, 1);
  assert.deepEqual(x.calls, [[CALLBACK, center, OBSERVER, name, object, info]]);
  await x.f('_CFNotificationCenterPostNotificationWithOptions', center, name, object, 0, 3);
  assert.equal(x.calls.length, 2);
  await x.f('_CFNotificationCenterPostNotification', center, await x.str('Other'), object, 0, 1);
  assert.equal(x.calls.length, 2);
  await x.f('_CFNotificationCenterRemoveEveryObserver', center, OBSERVER);
  await x.f('_CFNotificationCenterPostNotification', center, name, object, 0, 1);
  assert.equal(x.calls.length, 2);
});

test('the Darwin notification center is distinct and delivers by name only', async t => {
  const x = await setup(t);
  const local = await x.f('_CFNotificationCenterGetLocalCenter'), darwin = await x.f('_CFNotificationCenterGetDarwinNotifyCenter');
  assert.notEqual(darwin, local);
  assert.equal(await x.f('_CFNotificationCenterGetDarwinNotifyCenter'), darwin);
  assert.equal(await x.f('_CFGetTypeID', darwin), await x.f('_CFNotificationCenterGetTypeID'));
  const name = await x.str('com.example.darwin.ping'), other = await x.str('com.example.darwin.pong');
  await x.f('_CFNotificationCenterAddObserver', darwin, OBSERVER, CALLBACK, name, 0, 4);
  await x.f('_CFNotificationCenterAddObserver', darwin, SECOND_OBSERVER, OTHER, other, 0, 4);
  await x.f('_CFNotificationCenterPostNotification', darwin, name, 0, await x.send(x.cls('NSDictionary'), 'dictionary'), 1);
  assert.deepEqual(x.calls, [[CALLBACK, darwin, OBSERVER, name, 0, 0]]);
  await x.f('_CFNotificationCenterPostNotification', local, name, 0, 0, 1);
  assert.equal(x.calls.length, 1);
  await x.f('_CFNotificationCenterRemoveObserver', darwin, OBSERVER, name, 0);
  await x.f('_CFNotificationCenterPostNotification', darwin, name, 0, 0, 1);
  await x.f('_CFNotificationCenterPostNotification', darwin, other, 0, 0, 1);
  assert.deepEqual(x.calls.map(([pc]) => pc), [CALLBACK, OTHER]);
  await x.f('_CFNotificationCenterRemoveEveryObserver', darwin, SECOND_OBSERVER);
  await x.f('_CFNotificationCenterPostNotification', darwin, other, 0, 0, 1);
  assert.equal(x.calls.length, 2);
});
