import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp} from './service-app.mjs';
import {fixture} from './fixture.mjs';
import {withFiles} from './file-system.mjs';
import {withFramework} from './framework.mjs';
import {guestValues} from './guest-values.mjs';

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

test('a file has its own version and no other or conflicting ones', async t => {
  const x = await withFramework(await fixture(t, undefined, new Map(), withFiles), 'File versions'), v = guestValues(x);
  const at = async path => x.send(x.cls('NSURL'), 'fileURLWithPath:', await v.str(path));
  const url = await at('/Documents/save.dat'), copy = await at('/Documents/copy.dat');
  const versions = x.cls('NSFileVersion');
  assert.equal(await x.send(versions, 'currentVersionOfItemAtURL:', url), 0);
  const bytes = x.heap.string('abc');
  await x.send(await x.send(x.cls('NSData'), 'dataWithBytes:length:', bytes, 3), 'writeToURL:atomically:', url, 1);
  assert.equal(await x.send(await x.send(versions, 'unresolvedConflictVersionsOfItemAtURL:', url), 'count'), 0);
  assert.equal(await x.send(await x.send(versions, 'otherVersionsOfItemAtURL:', url), 'count'), 0);
  assert.equal(await x.send(versions, 'removeOtherVersionsOfItemAtURL:error:', url, 0), 1);
  const version = await x.send(versions, 'currentVersionOfItemAtURL:', url);
  assert.equal(await v.text(await x.send(version, 'localizedName')), 'save.dat');
  assert.deepEqual([await x.send(version, 'isConflict'), await x.send(version, 'isResolved')], [0, 1]);
  assert.notEqual(await x.send(version, 'modificationDate'), 0);
  const identifier = await x.send(version, 'persistentIdentifier');
  assert.notEqual(await x.send(versions, 'versionOfItemAtURL:forPersistentIdentifier:', url, identifier), 0);
  assert.equal(await x.send(versions, 'versionOfItemAtURL:forPersistentIdentifier:', url, await v.str('older')), 0);
  assert.equal(await x.send(version, 'replaceItemAtURL:options:error:', copy, 0, 0), copy);
  assert.equal(await x.send(await x.send(x.cls('NSData'), 'dataWithContentsOfURL:', copy), 'length'), 3);
  const error = x.heap.zero(4);
  assert.equal(await x.send(version, 'removeAndReturnError:', error), 0);
  assert.equal(await x.send(x.read(error), 'code'), 3328);
});
