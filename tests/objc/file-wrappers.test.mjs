import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';

const ATOMIC = 1, UPDATE_NAMES = 2;
const withFiles = (cpu, heap) => {
  const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
  const files = fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage());
  return {sys: {funcs: {...files, ___error: () => errno}, setMetadata: files.setMetadata, protection: async () => undefined}};
};
async function setup(t) {
  const x = await fixture(t, undefined, undefined, withFiles), v = guestValues(x);
  const manager = await x.send(x.cls('NSFileManager'), 'defaultManager');
  const make = async (selector, ...args) => x.send(await x.send(x.cls('NSFileWrapper'), 'alloc'), selector, ...args);
  const data = text => x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string(text), text.length);
  const contents = async pointer => String.fromCharCode(...v.bytes(await x.send(pointer, 'bytes'), await x.send(pointer, 'length')));
  const url = async path => x.send(x.cls('NSURL'), 'fileURLWithPath:', await v.str(path));
  const file = async (text, name) => {
    const wrapper = await make('initRegularFileWithContents:', await data(text));
    if (name) await x.send(wrapper, 'setPreferredFilename:', await v.str(name));
    return wrapper;
  };
  const save = async (path, text) => x.send(await data(text), 'writeToFile:atomically:', await v.str(path), 1);
  const load = async path => contents(await x.send(x.cls('NSData'), 'dataWithContentsOfFile:', await v.str(path)));
  const child = async (wrapper, name) => x.send(await x.send(wrapper, 'fileWrappers'), 'objectForKey:', await v.str(name));
  const names = async wrapper => (await v.texts(await x.send(await x.send(wrapper, 'fileWrappers'), 'allKeys'))).toSorted();
  const listing = async path => (await v.texts(await x.send(manager, 'contentsOfDirectoryAtPath:error:', await v.str(path), 0))).toSorted();
  const write = async (wrapper, path, options = 0, error = 0) => x.send(wrapper, 'writeToURL:options:originalContentsURL:error:', await url(path), options, 0, error);
  return {...x, ...v, manager, make, data, contents, url, file, save, load, child, names, listing, write};
}

test('directory wrappers give children unique names and follow a change of preferred name', async t => {
  const x = await setup(t), first = await x.file('one', 'a.txt'), second = await x.file('two', 'a.txt');
  const folder = await x.make('initDirectoryWithFileWrappers:', 0);
  assert.equal(await x.send(folder, 'isDirectory'), 1);
  assert.equal(await x.send(folder, 'isRegularFile'), 0);
  assert.equal(await x.text(await x.send(folder, 'addFileWrapper:', first)), 'a.txt');
  const taken = await x.text(await x.send(folder, 'addFileWrapper:', second));
  assert.equal(taken, '1__#$!@%!#__a.txt');
  assert.equal(await x.text(await x.send(folder, 'keyForFileWrapper:', second)), taken);
  await x.send(second, 'setPreferredFilename:', await x.str('b.txt'));
  assert.deepEqual(await x.names(folder), ['a.txt', 'b.txt']);
  await x.send(folder, 'removeFileWrapper:', first);
  assert.deepEqual(await x.names(folder), ['b.txt']);
  assert.equal(await x.send(folder, 'keyForFileWrapper:', first), 0);
  assert.equal(await x.text(await x.send(folder, 'addRegularFileWithContents:preferredFilename:', await x.data('three'), await x.str('c.txt'))), 'c.txt');
  assert.equal(await x.contents(await x.send(await x.child(folder, 'c.txt'), 'regularFileContents')), 'three');
  const unnamed = await x.file('four');
  assert.equal(await x.send(unnamed, 'preferredFilename'), 0);
  await assert.rejects(x.send(folder, 'addFileWrapper:', unnamed));
  await assert.rejects(x.send(folder, 'regularFileContents'));
  await assert.rejects(x.send(unnamed, 'fileWrappers'));
  await assert.rejects(x.send(unnamed, 'setPreferredFilename:', 0));
  const named = await x.make('initDirectoryWithFileWrappers:', await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', unnamed, await x.str('key.txt')));
  assert.deepEqual(await x.names(named), ['key.txt']);
  assert.equal(await x.text(await x.send(unnamed, 'preferredFilename')), 'key.txt');
});

test('a package is written, read back and replaced as a whole', async t => {
  const x = await setup(t), inner = await x.make('initDirectoryWithFileWrappers:', 0), folder = await x.make('initDirectoryWithFileWrappers:', 0);
  await x.send(inner, 'setPreferredFilename:', await x.str('Data'));
  const level = await x.file('level 1', 'level.txt');
  await x.send(inner, 'addFileWrapper:', level);
  await x.send(folder, 'addFileWrapper:', inner);
  await x.send(folder, 'addFileWrapper:', await x.file('', 'empty'));
  assert.equal(await x.write(folder, '/Documents/Game.pkg', ATOMIC | UPDATE_NAMES), 1);
  assert.equal(await x.text(await x.send(level, 'filename')), 'level.txt');
  assert.equal(await x.load('/Documents/Game.pkg/Data/level.txt'), 'level 1');
  assert.deepEqual(await x.listing('/Documents'), ['Game.pkg', 'SaveGames']);

  const read = await x.make('initWithURL:options:error:', await x.url('/Documents/Game.pkg'), 0, 0);
  assert.equal(await x.text(await x.send(read, 'filename')), 'Game.pkg');
  assert.deepEqual(await x.names(read), ['Data', 'empty']);
  const data = await x.child(read, 'Data');
  assert.equal(await x.contents(await x.send(await x.child(data, 'level.txt'), 'regularFileContents')), 'level 1');
  assert.equal(await x.send(read, 'matchesContentsOfURL:', await x.url('/Documents/Game.pkg')), 1);
  assert.equal(await x.text(await x.send(await x.send(read, 'fileAttributes'), 'objectForKey:', await x.str('NSFileType'))), 'NSFileTypeDirectory');

  await x.save('/Documents/Game.pkg/extra', 'new');
  assert.equal(await x.send(read, 'matchesContentsOfURL:', await x.url('/Documents/Game.pkg')), 0);
  assert.equal(await x.send(read, 'readFromURL:options:error:', await x.url('/Documents/Game.pkg'), 0, 0), 1);
  assert.equal(await x.child(read, 'Data'), data);
  assert.deepEqual(await x.names(read), ['Data', 'empty', 'extra']);
  await x.send(read, 'removeFileWrapper:', data);
  assert.equal(await x.write(read, '/Documents/Game.pkg'), 1);
  assert.deepEqual(await x.listing('/Documents/Game.pkg'), ['empty', 'extra']);
  assert.deepEqual(await x.listing('/Documents'), ['Game.pkg', 'SaveGames']);
});

test('failed reads and writes report Cocoa errors and leave files as they were', async t => {
  const x = await setup(t), error = x.heap.zero(4), code = async () => x.send(x.read(error), 'code');
  assert.equal(await x.make('initWithURL:options:error:', await x.url('/Documents/none'), 0, error), 0);
  assert.equal(await code(), 260);
  const web = await x.send(x.cls('NSURL'), 'URLWithString:', await x.str('http://example.com/a'));
  assert.equal(await x.make('initWithURL:options:error:', web, 0, error), 0);
  assert.equal(await code(), 262);
  assert.equal(await x.write(await x.file('x'), '/Documents/missing/a', 0, error), 0);
  assert.equal(await code(), 4);
  await x.save('/Documents/keep', 'old');
  const link = await x.make('initSymbolicLinkWithDestinationURL:', await x.url('/Documents/keep')), folder = await x.make('initDirectoryWithFileWrappers:', 0);
  assert.equal(await x.send(link, 'isSymbolicLink'), 1);
  await x.send(link, 'setPreferredFilename:', await x.str('link'));
  await x.send(folder, 'addFileWrapper:', link);
  assert.equal(await x.write(folder, '/Documents/keep', 0, error), 0);
  assert.equal(await code(), 512);
  assert.equal(await x.load('/Documents/keep'), 'old');
  assert.deepEqual(await x.listing('/Documents'), ['SaveGames', 'keep']);
});
