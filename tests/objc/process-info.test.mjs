import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

test('NSProcessInfo describes the guest process like libc does', async t => {
  const x = await fixture(t), {str, text, texts} = guestValues(x);
  const info = await x.send(x.cls('NSProcessInfo'), 'processInfo');
  assert.equal(await x.send(info, 'processIdentifier'), 1);
  assert.equal(await text(await x.send(info, 'hostName')), 'localhost');
  assert.equal(await x.send(info, 'operatingSystem'), 5);
  assert.equal(await text(await x.send(info, 'operatingSystemName')), 'NSMACHOperatingSystem');
  const environment = await x.send(info, 'environment');
  assert.equal(await text(await x.send(environment, 'objectForKey:', await str('TMPDIR'))), '/tmp/');
  assert.equal(await text(await x.send(info, 'processName')), 'Test');
  await x.send(info, 'setProcessName:', await str('Renamed'));
  assert.equal(await text(await x.send(info, 'processName')), 'Renamed');
  assert.deepEqual(await texts(await x.send(info, 'arguments')), []);
});
test('activity assertions return a token that can be ended', async t => {
  const x = await fixture(t), {str} = guestValues(x);
  const info = await x.send(x.cls('NSProcessInfo'), 'processInfo');
  const token = await x.send(info, 'beginActivityWithOptions:reason:', 0xff, await str('saving'));
  assert.ok(token);
  await x.send(info, 'endActivity:', token);
});
