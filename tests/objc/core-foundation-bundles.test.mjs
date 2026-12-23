import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {dlImports} from '../../src/runtime/ios/libc/dl-imports.ts';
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
const symbols = {resolve: (name, scope) => scope === 'app' ? ({_answer: 0x4001, _table: 0x5000})[name] : ({_answer: 0x6001})[name]};
const withFiles = (cpu, heap) => {
  const errno = heap.zero(4), ipa = {bundlePath: ROOT, info: {CFBundleIdentifier: 'com.test.fixture'}, has: p => files.has(p), entries: files};
  return {sys: {funcs: {...fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage()), ...dlImports(cpu, heap, symbols), ___error: () => errno}}};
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

test('CFBundle lists resources, localized resources, folders and package info', async t => {
  const x = await setup(t), {bundle} = x;
  const path = async url => x.text(await x.f('_CFURLCopyFileSystemPath', url, 0));
  const paths = async array => {
    const out = [];
    for (let at = 0, n = await x.f('_CFArrayGetCount', array); at < n; at++) out.push(await path(await x.f('_CFArrayGetValueAtIndex', array, at)));
    return out.sort();
  };
  const levels = await x.f('_CFBundleCopyResourceURLsOfType', bundle, await x.str('xml'), await x.str('levels'));
  assert.deepEqual(await paths(levels), [`/${ROOT}/levels/one.xml`, `/${ROOT}/levels/two.xml`]);
  const root = await x.f('_CFBundleCopyBundleURL', bundle);
  const inDirectory = await x.f('_CFBundleCopyResourceURLsOfTypeInDirectory', root, await x.str('xml'), await x.str('levels'));
  assert.equal((await paths(inDirectory)).length, 2);
  const french = await x.f('_CFBundleCopyResourceURLForLocalization', bundle, await x.str('Intro'), await x.str('txt'), 0, await x.str('fr'));
  assert.equal(await path(french), `/${ROOT}/fr.lproj/Intro.txt`);
  assert.equal(await x.f('_CFBundleCopyResourceURLForLocalization', bundle, await x.str('Intro'), await x.str('txt'), 0, await x.str('de')), 0);
  const localized = await x.f('_CFBundleCopyResourceURLsOfTypeForLocalization', bundle, await x.str('txt'), 0, await x.str('en'));
  assert.deepEqual(await paths(localized), [`/${ROOT}/en.lproj/Intro.txt`]);
  assert.equal(await path(await x.f('_CFBundleCopyPrivateFrameworksURL', bundle)), `/${ROOT}/Frameworks`);
  assert.equal(await x.f('_CFBundleCopySharedSupportURL', bundle), 0);
  const extra = await x.f('_CFURLCreateWithFileSystemPath', 0, await x.str(`/${ROOT}/Extra.bundle`), 0, 1);
  const info = await x.f('_CFBundleCopyInfoDictionaryForURL', extra);
  assert.equal(await x.text(await x.f('_CFDictionaryGetValue', info, await x.str('CFBundleIdentifier'))), 'com.test.extra');
  const aux = await x.f('_CFBundleCreate', 0, extra);
  assert.equal(await path(await x.f('_CFBundleCopyAuxiliaryExecutableURL', aux, await x.str('data.txt'))), `/${ROOT}/Extra.bundle/data.txt`);
  const type = x.heap.zero(4), creator = x.heap.zero(4);
  await x.f('_CFBundleGetPackageInfo', bundle, type, creator);
  assert.equal(x.read(type), 0x4150504c);
  assert.equal(x.read(creator), 0x3f3f3f3f);
  assert.equal(await x.f('_CFBundleIsExecutableLoaded', bundle), 1);
  assert.equal(await x.f('_CFBundleIsExecutableLoaded', aux), 0);
  assert.equal(await x.f('_CFArrayGetCount', await x.f('_CFBundleGetAllBundles')) >= 2, true);
  const preferred = await x.f('_CFBundleCopyLocalizationsForPreferences', await x.array([await x.str('en'), await x.str('fr')]), await x.array([await x.str('fr')]));
  assert.equal(await x.text(await x.f('_CFArrayGetValueAtIndex', preferred, 0)), 'fr');
});

test('CFBundle finds the symbols of the app and loads no other code', async t => {
  const x = await setup(t), {bundle} = x, out = x.heap.zero(8), error = x.heap.zero(4);
  const url = async path => x.f('_CFURLCreateWithFileSystemPath', 0, await x.str(`/${ROOT}/${path}`), 0, 1);
  assert.equal(await x.f('_CFBundleGetFunctionPointerForName', bundle, await x.str('answer')), 0x4001);
  assert.equal(await x.f('_CFBundleGetFunctionPointerForName', bundle, await x.str('nothing')), 0);
  assert.equal(await x.f('_CFBundleGetDataPointerForName', bundle, await x.str('table')), 0x5000);
  x.write(out, 7);
  await x.f('_CFBundleGetFunctionPointersForNames', bundle, await x.array([await x.str('nothing'), await x.str('answer')]), out);
  assert.deepEqual([x.read(out), x.read(out + 4)], [0, 0x4001]);
  assert.equal(await x.f('_CFBundleLoadExecutable', bundle), 1);

  const extra = await x.f('_CFBundleCreate', 0, await url('Extra.bundle'));
  assert.equal(await x.f('_CFBundleGetFunctionPointerForName', extra, await x.str('answer')), 0);
  assert.equal(await x.f('_CFBundleLoadExecutableAndReturnError', extra, error), 0);
  assert.equal(await x.send(x.read(error), 'code'), 3587);
  assert.equal(await x.f('_CFBundlePreflightExecutable', extra, 0), 0);
  assert.equal(await x.send(extra, 'isLoaded'), 0);

  const info = await x.f('_CFBundleCopyInfoDictionaryInDirectory', await url('Extra.bundle'));
  assert.equal(await x.text(await x.send(info, 'objectForKey:', await x.str('CFBundleIdentifier'))), 'com.test.extra');
  assert.equal(await x.send(await x.f('_CFBundleCopyExecutableArchitecturesForURL', await url('Extra.bundle')), 'count'), 1);
  assert.equal(await x.f('_CFBundleGetPackageInfoInDirectory', await url('Extra.bundle'), out, 0), 1);
  assert.equal(x.read(out), 0x4150504c, 'APPL');
  assert.equal(await x.f('_CFBundleGetPackageInfoInDirectory', await url('none.bundle'), out, 0), 0);
  assert.deepEqual(await x.list(await x.f('_CFBundleCreateBundlesFromDirectory', 0, await url(''), await x.str('bundle'))), [extra]);
});

test('the bundle of a system framework is loaded and has the symbols of the system', async t => {
  const x = await setup(t), error = x.heap.zero(4);
  const at = async path => x.send(x.cls('NSBundle'), 'bundleWithPath:', await x.str(path));
  const kit = await at('/System/Library/Frameworks/GameKit.framework');
  assert.notEqual(kit, 0);
  for (const selector of ['load', 'isLoaded']) assert.equal(await x.send(kit, selector), 1, selector);
  for (const selector of ['loadAndReturnError:', 'preflightAndReturnError:']) assert.equal(await x.send(kit, selector, error), 1, selector);
  assert.equal(await x.f('_CFBundleGetFunctionPointerForName', kit, await x.str('answer')), 0x6001);
  assert.equal(await x.f('_CFBundleGetFunctionPointerForName', x.bundle, await x.str('answer')), 0x4001);
  assert.equal(await at('/System/Library/Frameworks/NoSuchKit.framework'), 0);
  assert.deepEqual(await x.list(await x.send(x.cls('NSBundle'), 'allFrameworks')), [kit]);
  assert.equal((await x.list(await x.send(x.cls('NSBundle'), 'allBundles'))).includes(kit), false);
  const maps = await at('/System/Library/Frameworks/MapKit.framework');
  assert.equal(await x.send(maps, 'classNamed:', await x.str('MKMapView')), await x.f('_NSClassFromString', await x.str('MKMapView')));
  assert.notEqual(x.cls('MKMapView'), 0);
  const extra = await at(`/${ROOT}/Extra.bundle`);
  assert.equal(await x.send(extra, 'load'), 0);
});
