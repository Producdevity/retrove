import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
import { guestValues } from './guest-values.mjs';
import { archiveOf, archives, described, uid } from './apple-archive.mjs';

async function session(t, options) {
  const x = await fixture(t, () => {}, new Map(), options);
  return { x, v: guestValues(x), ...archives(x) };
}
test('a request cannot be archived, and an archived one is refused', async t => {
  const s = await session(t), url = await s.x.send(s.x.cls('NSURL'), 'URLWithString:', await s.v.str('http://example.invalid/a'));
  for (const name of ['NSURLRequest', 'NSMutableURLRequest'])
    await assert.rejects(s.tree(await s.x.send(s.x.cls(name), 'requestWithURL:', url)), /NSInvalidArchiveOperationException.*NSURLRequest cannot be archived/);
  await assert.rejects(s.read(archiveOf({ $class: uid(2), $0: 2, $1: 9, $2: 22 }, described('NSURLRequest', 'NSObject'))), /Archived NSURLRequest cannot be read/);
  await assert.rejects(s.read(archiveOf({ $class: uid(2), $0: 2 }, described('NSURLResponse', 'NSObject'))), /unknown layout/);
});
test('an exception that an object raises while it is coded reaches the app', async t => {
  const thrown = [];
  const s = await session(t, { cxx: { objcType: () => 0, throwObjC: async exception => { thrown.push(exception); return 0; } } });
  const url = await s.x.send(s.x.cls('NSURL'), 'URLWithString:', await s.v.str('http://example.invalid/a'));
  const request = await s.x.send(s.x.cls('NSURLRequest'), 'requestWithURL:', url);
  await s.x.send(s.x.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', request);
  assert.equal(await s.v.text(await s.x.send(thrown[0], 'name')), 'NSInvalidArchiveOperationException');
});
