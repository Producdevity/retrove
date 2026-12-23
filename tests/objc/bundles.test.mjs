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
  return {sys: {funcs: {...fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage()), ___error: () => errno}}};
};
async function setup(t) {
  const x = await fixture(t, undefined, files, withFiles), values = guestValues(x);
  const NSBundle = x.cls('NSBundle'), main = await x.send(NSBundle, 'mainBundle');
  return {x, ...values, NSBundle, main};
}

test('bundles open directories and are shared by path', async t => {
  const {x, str, text, NSBundle, main} = await setup(t);
  assert.equal(await x.send(NSBundle, 'bundleWithPath:', await str(`/${ROOT}`)), main);
  const extra = await x.send(NSBundle, 'bundleWithPath:', await str(`/${ROOT}/Extra.bundle`));
  assert.ok(extra && extra !== main);
  assert.equal(await x.send(NSBundle, 'bundleWithPath:', await str(`/${ROOT}/Extra.bundle/`)), extra);
  assert.equal(await text(await x.send(extra, 'bundlePath')), `/${ROOT}/Extra.bundle`);
  assert.equal(await text(await x.send(extra, 'bundleIdentifier')), 'com.test.extra');
  assert.equal(await x.send(NSBundle, 'bundleWithIdentifier:', await str('com.test.extra')), extra);
  assert.equal(await x.send(NSBundle, 'bundleWithIdentifier:', await str('com.test.fixture')), main);
  assert.equal(await x.send(NSBundle, 'bundleWithIdentifier:', await str('com.none')), 0);
  assert.equal(await x.send(NSBundle, 'bundleWithPath:', await str('/Documents/none')), 0);
  const url = await x.send(x.cls('NSURL'), 'fileURLWithPath:isDirectory:', await str(`/${ROOT}/Extra.bundle`), 1);
  assert.equal(await x.send(NSBundle, 'bundleWithURL:', url), extra);
  const created = await x.send(await x.send(NSBundle, 'alloc'), 'initWithPath:', await str(`/${ROOT}/Frameworks`));
  assert.equal(await text(await x.send(created, 'bundlePath')), `/${ROOT}/Frameworks`);
  assert.equal(await x.send(await x.send(NSBundle, 'alloc'), 'initWithPath:', await str('/none')), 0);
  const info = await x.send(extra, 'infoDictionary');
  assert.equal(await text(await x.send(info, 'objectForKey:', await str('CFBundleExecutable'))), 'Extra');
  assert.equal(await text(await x.send(extra, 'executablePath')), `/${ROOT}/Extra.bundle/Extra`);
  assert.equal(await text(await x.send(await x.send(extra, 'executableURL'), 'path')), `/${ROOT}/Extra.bundle/Extra`);
  assert.equal(await text(await x.send(extra, 'developmentLocalization')), 'en');
  assert.equal(await x.send(main, 'privateFrameworksPath') > 0, true);
  assert.equal(await x.send(extra, 'privateFrameworksPath'), 0);
  assert.equal(await x.send(await x.send(NSBundle, 'allBundles'), 'count') >= 2, true);
});

test('resources resolve through subdirectories and localizations', async t => {
  const {x, str, text, texts, main, NSBundle} = await setup(t);
  const path = async (...args) => text(await x.send(main, 'pathForResource:ofType:inDirectory:', ...args));
  assert.equal(await path(await str('one'), await str('xml'), await str('levels')), `/${ROOT}/levels/one.xml`);
  assert.equal(await x.send(main, 'pathForResource:ofType:inDirectory:', await str('three'), await str('xml'), await str('levels')), 0);
  assert.equal(await text(await x.send(main, 'pathForResource:ofType:', await str('icon.png'), 0)), `/${ROOT}/icon.png`);
  assert.equal(await text(await x.send(main, 'pathForResource:ofType:inDirectory:forLocalization:', await str('Intro'), await str('txt'), 0, await str('fr'))), `/${ROOT}/fr.lproj/Intro.txt`);
  assert.equal(await text(await x.send(main, 'pathForResource:ofType:', await str('Intro'), await str('txt'))), `/${ROOT}/en.lproj/Intro.txt`);
  assert.deepEqual(await texts(await x.send(main, 'pathsForResourcesOfType:inDirectory:', await str('xml'), await str('levels'))), [`/${ROOT}/levels/one.xml`, `/${ROOT}/levels/two.xml`]);
  const url = await x.send(main, 'URLForResource:withExtension:subdirectory:', await str('two'), await str('xml'), await str('levels'));
  assert.equal(await text(await x.send(url, 'path')), `/${ROOT}/levels/two.xml`);
  const urls = await x.send(main, 'URLsForResourcesWithExtension:subdirectory:', await str('xml'), await str('levels'));
  assert.equal(await x.send(urls, 'count'), 2);
  const rootURL = await x.send(x.cls('NSURL'), 'fileURLWithPath:isDirectory:', await str(`/${ROOT}`), 1);
  const classURL = await x.send(NSBundle, 'URLForResource:withExtension:subdirectory:inBundleWithURL:', await str('one'), await str('xml'), await str('levels'), rootURL);
  assert.equal(await text(await x.send(classURL, 'path')), `/${ROOT}/levels/one.xml`);
  const bundle = await x.send(NSBundle, 'bundleWithPath:', await str(`/${ROOT}/Extra.bundle`));
  assert.equal(await text(await x.send(bundle, 'pathForResource:ofType:', await str('data'), await str('txt'))), `/${ROOT}/Extra.bundle/data.txt`);
  assert.equal(await x.send(bundle, 'pathForResource:ofType:', await str('icon'), await str('png')), 0);
  assert.equal(await text(await x.send(main, 'pathForResource:ofType:', await str('Extra'), await str('bundle'))), `/${ROOT}/Extra.bundle`);
});

test('localizations follow the bundle folders and the user languages', async t => {
  const {x, str, text, texts, array, main, NSBundle} = await setup(t);
  assert.deepEqual((await texts(await x.send(main, 'localizations'))).sort(), ['en', 'fr']);
  assert.equal((await texts(await x.send(main, 'preferredLocalizations')))[0], 'en');
  const pick = async (available, preferred) => texts(await x.send(NSBundle, 'preferredLocalizationsFromArray:forPreferences:', await array(await Promise.all(available.map(str))), await array(await Promise.all(preferred.map(str)))));
  assert.deepEqual(await pick(['en', 'fr', 'zh-Hans'], ['fr-CA', 'en']), ['fr', 'en']);
  assert.deepEqual(await pick(['en', 'de'], ['ja']), ['en']);
  assert.deepEqual(await pick(['English', 'French'], ['fr']), ['French']);
  const table = await x.send(main, 'localizedStringForKey:value:table:', await str('hi'), await str('x'), 0);
  assert.equal(await text(table), 'Hello');
  assert.equal(await text(await x.send(main, 'localizedStringForKey:value:table:', await str('none'), await str('fallback'), 0)), 'fallback');
  const dictionary = await x.send(main, 'localizedInfoDictionary');
  assert.equal(await text(await x.send(dictionary, 'objectForKey:', await str('CFBundleDisplayName'))), 'Game');
});
