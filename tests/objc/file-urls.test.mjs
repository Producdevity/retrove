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
const setup = async t => { const x = await fixture(t, undefined, undefined, withFiles); return {x, ...guestValues(x)}; };

test('file URLs edit their path components', async t => {
  const {x, str, text, array} = await setup(t), URL = x.cls('NSURL');
  const file = await x.send(URL, 'fileURLWithPath:isDirectory:', await str('/Documents/save.dat'), 0);
  const path = async url => text(await x.send(url, 'path'));
  assert.equal(await path(await x.send(file, 'URLByDeletingLastPathComponent')), '/Documents');
  assert.equal(await path(await x.send(file, 'URLByDeletingPathExtension')), '/Documents/save');
  assert.equal(await path(await x.send(file, 'URLByAppendingPathExtension:', await str('bak'))), '/Documents/save.dat.bak');
  const folder = await x.send(URL, 'fileURLWithPath:isDirectory:', await str('/Documents'), 1);
  const child = await x.send(folder, 'URLByAppendingPathComponent:isDirectory:', await str('sub'), 1);
  assert.equal(await text(await x.send(child, 'absoluteString')), 'file:///Documents/sub/');
  assert.equal(await path(await x.send(file, 'standardizedURL')), '/Documents/save.dat');
  const parts = await array([await str('/'), await str('tmp'), await str('a')]);
  assert.equal(await path(await x.send(URL, 'fileURLWithPathComponents:', parts)), '/tmp/a');
});

test('initializers build URLs from parts', async t => {
  const {x, str, text} = await setup(t), URL = x.cls('NSURL');
  const base = await x.send(URL, 'URLWithString:', await str('http://example.com/a/'));
  const relative = await x.send(await x.send(URL, 'alloc'), 'initWithString:relativeToURL:', await str('b'), base);
  assert.equal(await text(await x.send(relative, 'absoluteString')), 'http://example.com/a/b');
  const built = await x.send(await x.send(URL, 'alloc'), 'initWithScheme:host:path:', await str('https'), await str('h.test'), await str('/p'));
  assert.equal(await text(await x.send(built, 'absoluteString')), 'https://h.test/p');
  const folder = await x.send(await x.send(URL, 'alloc'), 'initFileURLWithPath:isDirectory:', await str('/Documents/x'), 1);
  assert.equal(await text(await x.send(folder, 'absoluteString')), 'file:///Documents/x/');
  const buffer = x.heap.zero(32);
  assert.equal(await x.send(folder, 'getFileSystemRepresentation:maxLength:', buffer, 32), 1);
  assert.equal(await x.send(folder, 'getFileSystemRepresentation:maxLength:', buffer, 4), 0);
});

test('resource values come from the guest file system', async t => {
  const {x, str, text} = await setup(t), URL = x.cls('NSURL'), manager = await x.send(x.cls('NSFileManager'), 'defaultManager');
  const error = x.heap.zero(4), out = x.heap.zero(4);
  await x.send(manager, 'createDirectoryAtPath:withIntermediateDirectories:attributes:error:', await str('/Documents/dir'), 1, 0, error);
  assert.ok(await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string('abc'), 3));
  const data = await x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string('abc'), 3);
  assert.equal(await x.send(data, 'writeToFile:atomically:', await str('/Documents/dir/f.txt'), 1), 1);
  const folder = await x.send(URL, 'fileURLWithPath:isDirectory:', await str('/Documents/dir'), 1);
  const file = await x.send(URL, 'fileURLWithPath:isDirectory:', await str('/Documents/dir/f.txt'), 0);
  assert.equal(await x.send(file, 'getResourceValue:forKey:error:', out, await str('NSURLFileSizeKey'), error), 1);
  assert.equal(await x.send(x.read(out), 'intValue'), 3);
  assert.equal(await x.send(folder, 'getResourceValue:forKey:error:', out, await str('NSURLIsDirectoryKey'), error), 1);
  assert.equal(await x.send(x.read(out), 'boolValue'), 1);
  assert.equal(await x.send(file, 'checkResourceIsReachableAndReturnError:', error), 1);
  const values = await x.send(file, 'resourceValuesForKeys:error:', await x.send(x.cls('NSArray'), 'arrayWithObject:', await str('NSURLNameKey')), error);
  assert.equal(await text(await x.send(values, 'objectForKey:', await str('NSURLNameKey'))), 'f.txt');
  assert.equal(await x.send(file, 'setResourceValue:forKey:error:', await x.send(x.cls('NSNumber'), 'numberWithBool:', 1), await str('NSURLIsExcludedFromBackupKey'), error), 1);
  assert.equal(await x.send(file, 'getResourceValue:forKey:error:', out, await str('NSURLIsExcludedFromBackupKey'), error), 1);
  assert.equal(await x.send(x.read(out), 'boolValue'), 1);
  const missing = await x.send(URL, 'fileURLWithPath:isDirectory:', await str('/Documents/none'), 0);
  assert.equal(await x.send(missing, 'checkResourceIsReachableAndReturnError:', error), 0);
  assert.equal(await x.send(x.read(error), 'code'), 260);
  const remote = await x.send(URL, 'URLWithString:', await str('http://a.test/'));
  assert.equal(await x.send(remote, 'checkResourceIsReachableAndReturnError:', error), 0);
});
