import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp} from './service-app.mjs';

async function setup(t) {
  const x = await serviceApp(t, ['note:']);
  const center = await x.send(x.cls('NSNotificationCenter'), 'defaultCenter');
  await x.send(center, 'addObserver:selector:name:object:', x.state.observer, x.sel('note:'), 0, 0);
  const delivered = async () => Promise.all(x.calls.map(async ([, [, , n]]) => x.text(await x.send(n, 'name'))));
  const query = await x.send(await x.send(x.cls('NSMetadataQuery'), 'alloc'), 'init');
  return {...x, delivered, query};
}

test('an iCloud query without an account gathers no results on the next run loop turn', async t => {
  const x = await setup(t);
  assert.equal(await x.send(x.query, 'startQuery'), 0);
  const predicate = await x.send(x.cls('NSPredicate'), 'predicateWithValue:', 1);
  await x.send(x.query, 'setPredicate:', predicate);
  assert.equal(await x.send(await x.send(x.query, 'predicate'), 'evaluateWithObject:', 0), 1);
  const scope = await x.str('NSMetadataQueryUbiquitousDocumentsScope');
  await x.send(x.query, 'setSearchScopes:', await x.send(x.cls('NSArray'), 'arrayWithObject:', scope));
  assert.equal(await x.send(await x.send(x.query, 'searchScopes'), 'count'), 1);
  assert.equal(await x.send(x.query, 'startQuery'), 1);
  assert.equal(await x.send(x.query, 'startQuery'), 0);
  assert.deepEqual(await x.delivered(), []);
  await x.turn();
  assert.deepEqual(await x.delivered(), [
    'NSMetadataQueryDidStartGatheringNotification',
    'NSMetadataQueryDidFinishGatheringNotification',
  ]);
  await x.send(x.query, 'disableUpdates');
  assert.equal(await x.send(x.query, 'resultCount'), 0);
  assert.equal(await x.send(await x.send(x.query, 'results'), 'count'), 0);
  await assert.rejects(async () => x.send(x.query, 'resultAtIndex:', 0), /NSRangeException/);
  await x.send(x.query, 'stopQuery');
  assert.equal(await x.send(x.query, 'isStopped'), 1);
  await x.send(x.query, 'release');
});

test('local files have no other or conflicting versions', async t => {
  const x = await setup(t);
  const url = await x.send(x.cls('NSURL'), 'URLWithString:', await x.str('file:///tmp/save.dat'));
  const versions = x.cls('NSFileVersion');
  assert.equal(await x.send(await x.send(versions, 'unresolvedConflictVersionsOfItemAtURL:', url), 'count'), 0);
  assert.equal(await x.send(await x.send(versions, 'otherVersionsOfItemAtURL:', url), 'count'), 0);
  assert.equal(await x.send(versions, 'removeOtherVersionsOfItemAtURL:error:', url, 0), 1);
});
