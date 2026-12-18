import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';

const ROOT = 'Payload/Test.app';
const bytes = text => new TextEncoder().encode(text);
const infoPlist = `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.test.extra</string><key>CFBundleExecutable</key><string>Extra</string><key>CFBundleDevelopmentRegion</key><string>en</string></dict></plist>`;
const files = new Map(Object.entries({
  'icon.png': bytes('png'), 'levels/one.xml': bytes('1'), 'levels/two.xml': bytes('2'),
  'en.lproj/Localizable.strings': bytes('"hi" = "Hello";'), 'en.lproj/Intro.txt': bytes('en'), 'fr.lproj/Intro.txt': bytes('fr'),
  'en.lproj/InfoPlist.strings': bytes('"CFBundleDisplayName" = "Game";'),
  'Extra.bundle/Info.plist': bytes(infoPlist), 'Extra.bundle/data.txt': bytes('x'), 'Extra.bundle/Extra': bytes('bin'),
  'Frameworks/x.txt': bytes('x'),
}).map(([name, value]) => [`${ROOT}/${name}`, value]));
const withFiles = (cpu, heap) => {
  const errno = heap.zero(4), ipa = {bundlePath: ROOT, info: {CFBundleIdentifier: 'com.test.fixture'}, has: p => files.has(p), entries: files};
  return {sys: {funcs: {...fileImports(cpu, ipa, heap, errno, () => {}, memoryStorage()), ___error: () => errno}}};
};
async function setup(t) {
  const x = await fixture(t, undefined, files, withFiles);
  return {...x, ...guestValues(x), bundle: await x.f('_CFBundleGetMainBundle')};
}

test('CFBundle finds resources, localizations and info values', async t => {
  const x = await setup(t), {bundle} = x;
  const path = async url => x.text(await x.f('_CFURLCopyFileSystemPath', url, 0));
  assert.equal(await path(await x.f('_CFBundleCopyBundleURL', bundle)), `/${ROOT}`);
  assert.equal(await path(await x.f('_CFBundleCopyResourcesDirectoryURL', bundle)), `/${ROOT}`);
  const level = await x.f('_CFBundleCopyResourceURL', bundle, await x.str('two'), await x.str('xml'), await x.str('levels'));
  assert.equal(await path(level), `/${ROOT}/levels/two.xml`);
  assert.equal(await x.f('_CFBundleCopyResourceURL', bundle, await x.str('missing'), await x.str('png'), 0), 0);
  const inDirectory = await x.f('_CFBundleCopyResourceURLInDirectory', await x.f('_CFBundleCopyBundleURL', bundle), await x.str('one'), await x.str('xml'), await x.str('levels'));
  assert.equal(await path(inDirectory), `/${ROOT}/levels/one.xml`);
  const identifier = await x.f('_CFBundleGetValueForInfoDictionaryKey', bundle, await x.str('CFBundleIdentifier'));
  assert.equal(await x.text(identifier), 'com.test.fixture');
  assert.equal(await x.f('_CFBundleGetValueForInfoDictionaryKey', bundle, await x.str('NoSuchKey')), 0);
  assert.equal(await x.text(await x.f('_CFBundleCopyLocalizedString', bundle, await x.str('hi'), await x.str('fallback'), 0)), 'Hello');
  assert.equal(await x.text(await x.f('_CFBundleCopyLocalizedString', bundle, await x.str('nope'), await x.str('fallback'), 0)), 'fallback');
  assert.notEqual(await x.f('_CFBundleCopyBundleLocalizations', bundle), 0);
  assert.equal(await x.f('_CFBundleGetBundleWithIdentifier', 0), 0);
  assert.equal(await x.f('_CFBundleCreate', 0, 0), 0);
  const created = await x.f('_CFBundleCreate', 0, await x.f('_CFURLCreateWithFileSystemPath', 0, await x.str(`/${ROOT}/Extra.bundle`), 0, 1));
  assert.notEqual(created, 0);
  assert.equal(await x.f('_CFBundleGetBundleWithIdentifier', await x.str('com.test.extra')), created);
  assert.equal(await x.f('_CFGetTypeID', bundle), await x.f('_CFBundleGetTypeID'));
});
