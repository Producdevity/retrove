import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {withFiles} from './files-fixture.mjs';
import {withFramework} from './framework.mjs';

const setup = async (t, call) => withFramework(await withFiles(t, call), 'CoreFoundationExtras');
const FACTORY = '68753A44-4D6F-1226-9C60-0050E4C00067', TYPE = 'AAAAAAAA-0000-0000-0000-000000000001', OTHER = 'AAAAAAAA-0000-0000-0000-000000000002';

test('CFPlugIn makes instances with the factories the app registers', async t => {
  const calls = [], x = await setup(t, (pc, args) => {calls.push([pc, args[0], args[1]]); return pc === 0x700 ? 0xbeef : 1;});
  const uuid = async text => x.f('_CFUUIDCreateFromString', 0, await x.str(text));
  const factory = await uuid(FACTORY), type = await uuid(TYPE), other = await uuid(OTHER);
  assert.equal(await x.f('_CFPlugInRegisterFactoryFunction', factory, 0x700), 1);
  assert.equal(await x.f('_CFPlugInRegisterPlugInType', factory, type), 1);
  const found = await x.f('_CFPlugInFindFactoriesForPlugInType', await uuid(TYPE));
  assert.equal(await x.f('_CFArrayGetCount', found), 1);
  assert.equal(await x.f('_CFEqual', await x.f('_CFArrayGetValueAtIndex', found, 0), factory), 1);
  assert.equal(await x.f('_CFPlugInInstanceCreate', 0, factory, type), 0xbeef);
  assert.deepEqual(calls, [[0x700, 0, type]]);
  assert.equal(await x.f('_CFPlugInInstanceCreate', 0, factory, other), 0, 'not a type of the factory');
  assert.equal(await x.f('_CFPlugInUnregisterPlugInType', factory, type), 1);
  assert.equal(await x.f('_CFPlugInInstanceCreate', 0, factory, type), 0);
  assert.equal(await x.f('_CFPlugInUnregisterFactory', factory), 1);
  assert.equal(await x.f('_CFPlugInUnregisterFactory', factory), 0);
  assert.equal(await x.f('_CFBundleGetPlugIn', await x.f('_CFBundleGetMainBundle')), 0, 'an app is no plug-in');

  const name = await x.str('Maker');
  const instance = await x.f('_CFPlugInInstanceCreateWithInstanceDataSize', 0, 16, 0x710, name, 0x720);
  const bytes = await x.f('_CFPlugInInstanceGetInstanceData', instance);
  assert.deepEqual([...x.cpu.read(bytes, 16)], Array(16).fill(0));
  assert.equal(await x.f('_CFPlugInInstanceGetFactoryName', instance), name);
  assert.equal(await x.f('_CFGetTypeID', instance), await x.f('_CFPlugInInstanceGetTypeID'));
  assert.equal(await x.f('_CFPlugInInstanceGetInterfaceFunctionTable', instance, name, x.out), 1);
  await x.f('_CFRelease', instance);
  assert.deepEqual(calls.slice(1), [[0x720, instance, name], [0x710, bytes, undefined]]);
});

test('CFFileSecurity keeps the properties that were set', async t => {
  const x = await setup(t), {out} = x, security = await x.f('_CFFileSecurityCreate', 0);
  assert.equal(await x.f('_CFFileSecurityGetOwner', security, out), 0);
  assert.equal(await x.f('_CFFileSecuritySetOwner', security, 501), 1);
  await x.f('_CFFileSecuritySetGroup', security, 20);
  await x.f('_CFFileSecuritySetMode', security, 0o644);
  const uuid = await x.f('_CFUUIDCreate', 0);
  await x.f('_CFFileSecuritySetOwnerUUID', security, uuid);
  const copy = await x.f('_CFFileSecurityCreateCopy', 0, security);
  assert.equal(await x.f('_CFFileSecurityClearProperties', security, 1 | 8), 1);
  assert.deepEqual([await x.f('_CFFileSecurityGetOwner', security, out), await x.f('_CFFileSecurityCopyOwnerUUID', security, out)], [0, 0]);
  assert.equal(await x.f('_CFFileSecurityGetOwner', copy, out), 1);
  assert.equal(x.read(out), 501);
  assert.equal(await x.f('_CFFileSecurityCopyOwnerUUID', copy, out), 1);
  assert.equal(x.read(out), uuid);
  x.write(out, 0xffff0000);
  assert.equal(await x.f('_CFFileSecurityGetMode', copy, out), 1);
  assert.equal(x.read(out), 0xffff0000 + 0o644, 'a mode_t has two bytes');
  assert.equal(await x.f('_CFFileSecurityCopyAccessControlList', copy, out), 0);
});

test('CFURLEnumerator walks a directory in the order its options ask for', async t => {
  const x = await setup(t), manager = await x.send(x.cls('NSFileManager'), 'defaultManager'), error = x.heap.zero(4);
  const make = async path => x.send(manager, 'createDirectoryAtPath:withIntermediateDirectories:attributes:error:', await x.str(path), 1, 0, 0);
  const file = async path => x.send(manager, 'createFileAtPath:contents:attributes:', await x.str(path), await x.data('x'), 0);
  await make('/Documents/walk/inner');
  for (const path of ['walk/a', 'walk/inner/b', 'walk/.hidden']) await file(`/Documents/${path}`);
  const root = await x.fileURL('/Documents/walk', 1);
  const walk = async (options, visit) => {
    const enumerator = await x.f('_CFURLEnumeratorCreateForDirectoryURL', 0, root, options, 0), seen = [];
    for (;;) {
      const result = await x.f('_CFURLEnumeratorGetNextURL', enumerator, x.out, error);
      if (result === 2) return seen;
      const name = await x.text(await x.f('_CFURLCopyLastPathComponent', x.read(x.out)));
      seen.push([result, name, await x.f('_CFURLEnumeratorGetDescendentLevel', enumerator)]);
      if (visit === name) await x.f('_CFURLEnumeratorSkipDescendents', enumerator);
    }
  };
  const sorted = list => list.toSorted((left, right) => left[1].localeCompare(right[1]));
  assert.deepEqual(sorted(await walk(0)), [[1, '.hidden', 1], [1, 'a', 1], [1, 'inner', 1]]);
  const pre = await walk(1 | 2);
  assert.deepEqual(sorted(pre), [[1, 'a', 1], [1, 'b', 2], [1, 'inner', 1]]);
  assert.equal(pre.findIndex(([, name]) => name === 'b'), pre.findIndex(([, name]) => name === 'inner') + 1);
  const post = await walk(1 | 2 | 32);
  assert.deepEqual(sorted(post), [[1, 'a', 1], [1, 'b', 2], [4, 'inner', 1]]);
  assert.equal(post.findIndex(([, name]) => name === 'inner'), post.findIndex(([, name]) => name === 'b') + 1);
  assert.deepEqual(sorted(await walk(1 | 2, 'inner')), [[1, 'a', 1], [1, 'inner', 1]]);

  const missing = await x.f('_CFURLEnumeratorCreateForDirectoryURL', 0, await x.fileURL('/Documents/none', 1), 0, 0);
  assert.equal(await x.f('_CFURLEnumeratorGetNextURL', missing, x.out, error), 3);
  assert.ok(await x.send(x.read(error), 'code'));
  const volumes = await x.f('_CFURLEnumeratorCreateForMountedVolumes', 0, 0, 0);
  assert.equal(await x.f('_CFURLEnumeratorGetNextURL', volumes, x.out, 0), 1);
  assert.equal(await x.text(await x.send(x.read(x.out), 'path')), '/');
  assert.equal(await x.f('_CFURLEnumeratorGetNextURL', volumes, x.out, 0), 2);
});

test('CFLocale converts Windows and Script Manager codes', async t => {
  const x = await setup(t);
  const name = async pointer => pointer && x.text(pointer);
  const windows = async code => name(await x.f('_CFLocaleCreateLocaleIdentifierFromWindowsLocaleCode', 0, code));
  assert.deepEqual([await windows(0x0409), await windows(0x0411), await windows(0x0804), await windows(0x1234)], ['en_US', 'ja_JP', 'zh_Hans_CN', 0]);
  const code = async text => x.f('_CFLocaleGetWindowsLocaleCodeFromLocaleIdentifier', await x.str(text));
  assert.deepEqual([await code('fr_CA'), await code('zh_TW'), await code('en_XX'), await code('xx')], [0x0c0c, 0x0404, 0x0009, 0]);
  const script = async (language, region) => name(await x.f('_CFLocaleCreateCanonicalLocaleIdentifierFromScriptManagerCodes', 0, language, region));
  assert.deepEqual([await script(0, 0), await script(11, 14), await script(11, -1), await script(0, 92), await script(0, 108)], ['en_US', 'ja_JP', 'ja', 'de_AT', 'en_IE']);
});
