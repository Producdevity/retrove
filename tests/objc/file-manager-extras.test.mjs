import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';

const withFiles = (cpu, heap) => {
  const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
  return {sys: {funcs: {...fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage()), ___error: () => errno}}};
};
async function setup(t) {
  const x = await fixture(t, undefined, undefined, withFiles), values = guestValues(x);
  const manager = await x.send(x.cls('NSFileManager'), 'defaultManager'), error = x.heap.zero(4);
  const write = async (path, content) => x.send(await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string(content), content.length), 'writeToFile:atomically:', await values.str(path), 1);
  const fileURL = async (path, dir) => x.send(x.cls('NSURL'), 'fileURLWithPath:isDirectory:', await values.str(path), dir);
  return {x, ...values, manager, error, write, fileURL};
}

test('tree walks, comparisons and access checks', async t => {
  const {x, str, texts, manager, error, write} = await setup(t);
  await x.send(manager, 'createDirectoryAtPath:withIntermediateDirectories:attributes:error:', await str('/Documents/a/b'), 1, 0, error);
  await write('/Documents/a/one.txt', 'one');
  await write('/Documents/a/b/two.txt', 'two');
  await write('/Documents/same.txt', 'one');
  assert.deepEqual((await texts(await x.send(manager, 'subpathsAtPath:', await str('/Documents/a')))).sort(), ['b', 'b/two.txt', 'one.txt']);
  assert.deepEqual((await texts(await x.send(manager, 'subpathsOfDirectoryAtPath:error:', await str('/Documents/a'), error))).sort(), ['b', 'b/two.txt', 'one.txt']);
  assert.equal(await x.send(manager, 'subpathsOfDirectoryAtPath:error:', await str('/Documents/none'), error), 0);
  assert.equal(await x.send(manager, 'contentsEqualAtPath:andPath:', await str('/Documents/a/one.txt'), await str('/Documents/same.txt')), 1);
  assert.equal(await x.send(manager, 'contentsEqualAtPath:andPath:', await str('/Documents/a/b/two.txt'), await str('/Documents/same.txt')), 0);
  assert.equal(await x.send(manager, 'isReadableFileAtPath:', await str('/Documents/same.txt')), 1);
  assert.equal(await x.send(manager, 'isWritableFileAtPath:', await str('/Documents/same.txt')), 1);
  assert.equal(await x.send(manager, 'isDeletableFileAtPath:', await str('/Documents/same.txt')), 1);
  assert.equal(await x.send(manager, 'isReadableFileAtPath:', await str('/Documents/none')), 0);
  assert.equal(await x.send(manager, 'isDeletableFileAtPath:', await str('/Documents/none')), 0);
  assert.equal(await x.send(manager, 'linkItemAtPath:toPath:error:', await str('/Documents/same.txt'), await str('/Documents/link'), error), 0);
  assert.equal(await x.send(x.read(error), 'code'), 45);
});

test('URL variants create, copy, list and enumerate', async t => {
  const {x, str, text, texts, list, manager, error, write, fileURL} = await setup(t);
  const dir = await fileURL('/Documents/d/e', 1);
  assert.equal(await x.send(manager, 'createDirectoryAtURL:withIntermediateDirectories:attributes:error:', dir, 1, 0, error), 1);
  await write('/Documents/d/e/f.txt', 'f');
  await write('/Documents/d/.hidden', 'h');
  const root = await fileURL('/Documents/d', 1);
  const listing = await list(await x.send(manager, 'contentsOfDirectoryAtURL:includingPropertiesForKeys:options:error:', root, 0, 0, error));
  assert.deepEqual((await Promise.all(listing.map(async u => text(await x.send(u, 'path'))))).sort(), ['/Documents/d/.hidden', '/Documents/d/e']);
  const visible = await list(await x.send(manager, 'contentsOfDirectoryAtURL:includingPropertiesForKeys:options:error:', root, 0, 4, error));
  assert.equal(visible.length, 1);
  const walk = await x.send(manager, 'enumeratorAtURL:includingPropertiesForKeys:options:errorHandler:', root, 0, 4, 0), found = [];
  for (let u = await x.send(walk, 'nextObject'); u; u = await x.send(walk, 'nextObject')) found.push(await text(await x.send(u, 'path')));
  assert.deepEqual(found, ['/Documents/d/e', '/Documents/d/e/f.txt']);
  const shallow = await x.send(manager, 'enumeratorAtURL:includingPropertiesForKeys:options:errorHandler:', root, 0, 5, 0);
  let count = 0;
  while (await x.send(shallow, 'nextObject')) count++;
  assert.equal(count, 1);
  assert.equal(await x.send(manager, 'copyItemAtURL:toURL:error:', root, await fileURL('/Documents/copy', 1), error), 1);
  assert.equal(await x.send(manager, 'fileExistsAtPath:', await str('/Documents/copy/e/f.txt')), 1);
  const remote = await x.send(x.cls('NSURL'), 'URLWithString:', await str('http://a.test/'));
  assert.equal(await x.send(manager, 'copyItemAtURL:toURL:error:', remote, root, error), 0);
  assert.equal(await x.send(x.read(error), 'code'), 262);
});

test('directory URLs, replacement and honest iCloud answers', async t => {
  const {x, str, text, manager, error, write, fileURL} = await setup(t);
  const out = x.heap.zero(4);
  const docs = await x.send(manager, 'URLForDirectory:inDomain:appropriateForURL:create:error:', 9, 1, 0, 1, error);
  assert.equal(await text(await x.send(docs, 'path')), '/Documents');
  const support = await x.send(manager, 'URLForDirectory:inDomain:appropriateForURL:create:error:', 14, 1, 0, 1, error);
  assert.equal(await text(await x.send(support, 'path')), '/Library/Application Support');
  assert.equal(await x.send(manager, 'fileExistsAtPath:', await str('/Library/Application Support')), 1);
  assert.equal(await x.send(manager, 'URLForDirectory:inDomain:appropriateForURL:create:error:', 9, 2, 0, 0, error), 0);
  await write('/Documents/old.txt', 'old');
  await write('/Documents/new.txt', 'new');
  assert.equal(await x.send(manager, 'replaceItemAtURL:withItemAtURL:backupItemName:options:resultingItemURL:error:', await fileURL('/Documents/old.txt', 0), await fileURL('/Documents/new.txt', 0), await str('old.bak'), 0, out, error), 1);
  assert.equal(await x.send(manager, 'fileExistsAtPath:', await str('/Documents/new.txt')), 0);
  assert.equal(await x.send(manager, 'fileExistsAtPath:', await str('/Documents/old.bak')), 1);
  assert.equal(await text(await x.send(x.read(out), 'path')), '/Documents/old.txt');
  const item = await fileURL('/Documents/old.txt', 0);
  assert.equal(await x.send(manager, 'isUbiquitousItemAtURL:', item), 0);
  assert.equal(await x.send(manager, 'URLForUbiquityContainerIdentifier:', 0), 0);
  assert.equal(await x.send(manager, 'startDownloadingUbiquitousItemAtURL:error:', item, error), 0);
  assert.equal(await x.send(x.read(error), 'code'), 3328);
  assert.equal(await x.send(manager, 'setUbiquitous:itemAtURL:destinationURL:error:', 1, item, item, error), 0);
  await x.send(manager, 'setDelegate:', 0x1234);
  assert.equal(await x.send(manager, 'delegate'), 0x1234);
});
