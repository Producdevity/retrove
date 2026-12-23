import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

async function setup(t) {
  const x = await fixture(t);
  return {...x, ...guestValues(x), data: name => x.objc.resolveData(name)};
}

test('CFURL builds, splits and edits URLs and file paths', async t => {
  const x = await setup(t), str = value => x.str(value);
  const url = await x.f('_CFURLCreateWithString', 0, await str('http://user@example.com:8080/a/b.txt?q=1#frag'), 0);
  assert.equal(await x.text(await x.f('_CFURLCopyScheme', url)), 'http');
  assert.equal(await x.text(await x.f('_CFURLCopyHostName', url)), 'example.com');
  assert.equal(await x.f('_CFURLGetPortNumber', url), 8080);
  assert.equal(await x.text(await x.f('_CFURLCopyPath', url)), '/a/b.txt');
  assert.equal(await x.text(await x.f('_CFURLCopyFragment', url, 0)), 'frag');
  assert.equal(await x.text(await x.f('_CFURLCopyLastPathComponent', url)), 'b.txt');
  assert.equal(await x.text(await x.f('_CFURLCopyPathExtension', url)), 'txt');
  assert.equal(await x.f('_CFURLCreateWithString', 0, 0, 0), 0);
  assert.equal(await x.f('_CFGetTypeID', url), await x.f('_CFURLGetTypeID'));

  const file = await x.f('_CFURLCreateWithFileSystemPath', 0, await str('/var/mobile/Documents'), 0, 1);
  const child = await x.f('_CFURLCreateCopyAppendingPathComponent', 0, file, await str('save.dat'), 0);
  assert.equal(await x.text(await x.f('_CFURLCopyFileSystemPath', child, 0)), '/var/mobile/Documents/save.dat');
  const buffer = x.heap.zero(64);
  assert.equal(await x.f('_CFURLGetFileSystemRepresentation', child, 1, buffer, 64), 1);
  assert.equal(String.fromCharCode(...x.cpu.read(buffer, 30)), '/var/mobile/Documents/save.dat');
  assert.equal(await x.f('_CFURLGetFileSystemRepresentation', child, 1, buffer, 4), 0);
  const parent = await x.f('_CFURLCreateCopyDeletingLastPathComponent', 0, child);
  assert.equal(await x.text(await x.f('_CFURLCopyFileSystemPath', parent, 0)), '/var/mobile/Documents');
  const renamed = await x.f('_CFURLCreateCopyAppendingPathExtension', 0, child, await str('bak'));
  assert.equal(await x.text(await x.f('_CFURLCopyLastPathComponent', renamed)), 'save.dat.bak');
  const stripped = await x.f('_CFURLCreateCopyDeletingPathExtension', 0, child);
  assert.equal(await x.text(await x.f('_CFURLCopyLastPathComponent', stripped)), 'save');
  assert.equal(await x.f('_CFURLHasDirectoryPath', child), 0);
  assert.equal(await x.f('_CFURLHasDirectoryPath', await x.f('_CFURLCreateWithString', 0, await str('file:///tmp/dir/'), 0)), 1);
});

test('CFLocale reports the identifier, components and canonical identifiers', async t => {
  const x = await setup(t), locale = await x.f('_CFLocaleCreate', 0, await x.str('fr_CA'));
  assert.equal(await x.text(await x.f('_CFLocaleGetIdentifier', locale)), 'fr_CA');
  assert.equal(await x.text(await x.f('_CFLocaleGetValue', locale, x.read(x.data('_kCFLocaleCountryCodeKey')))), 'CA');
  assert.equal(await x.text(await x.f('_CFLocaleGetValue', locale, x.read(x.data('_kCFLocaleLanguageCodeKey')))), 'fr');
  assert.equal(await x.text(await x.f('_CFLocaleCreateCanonicalLocaleIdentifierFromString', 0, await x.str('en-us'))), 'en_US');
  assert.notEqual(await x.f('_CFLocaleCopyCurrent'), 0);
  assert.notEqual(await x.f('_CFLocaleGetSystem'), 0);
  assert.notEqual(await x.f('_CFLocaleCopyPreferredLanguages'), 0);
  assert.equal(await x.f('_CFLocaleCreate', 0, 0), 0);
  assert.equal(await x.f('_CFGetTypeID', locale), await x.f('_CFLocaleGetTypeID'));
});

test('CFUUID round-trips through bytes and strings and compares by value', async t => {
  const x = await setup(t), text = '6BA7B810-9DAD-11D1-80B4-00C04FD430C8';
  const uuid = await x.f('_CFUUIDCreateFromString', 0, await x.str(text));
  assert.equal(await x.text(await x.f('_CFUUIDCreateString', 0, uuid)), text);
  const out = x.heap.zero(16);
  await x.f('_CFUUIDGetUUIDBytes', out, uuid);
  assert.deepEqual([...x.cpu.read(out, 4)], [0x6b, 0xa7, 0xb8, 0x10]);
  const words = [0, 4, 8, 12].map(at => x.read(out + at));
  const again = await x.f('_CFUUIDCreateFromUUIDBytes', 0, ...words);
  assert.equal(await x.f('_CFEqual', uuid, again), 1);
  const same = await x.f('_CFUUIDCreateWithBytes', 0, ...[...x.cpu.read(out, 16)]);
  assert.equal(await x.f('_CFEqual', uuid, same), 1);
  assert.equal(await x.f('_CFHash', uuid), await x.f('_CFHash', same));
  assert.equal(await x.f('_CFUUIDCreateFromString', 0, await x.str('not-a-uuid')), 0);
  assert.equal(await x.f('_CFUUIDCreateFromString', 0, 0), 0);
  const constant = await x.f('_CFUUIDGetConstantUUIDWithBytes', 0, ...[...x.cpu.read(out, 16)]);
  assert.equal(constant, await x.f('_CFUUIDGetConstantUUIDWithBytes', 0, ...[...x.cpu.read(out, 16)]));
  assert.equal(await x.f('_CFGetTypeID', uuid), await x.f('_CFUUIDGetTypeID'));
});

test('CFPreferences reads and writes the app domain through NSUserDefaults', async t => {
  const x = await setup(t), app = x.read(x.data('_kCFPreferencesCurrentApplication'));
  const key = await x.str('volume'), flag = x.heap.zero(4);
  assert.equal(await x.f('_CFPreferencesCopyAppValue', key, app), 0);
  await x.f('_CFPreferencesSetAppValue', key, await x.number(7), app);
  assert.equal(await x.f('_CFPreferencesGetAppIntegerValue', key, app, flag), 7);
  assert.equal(x.cpu.read(flag, 1)[0], 1);
  assert.equal(await x.f('_CFPreferencesGetAppIntegerValue', await x.str('absent'), app, flag), 0);
  assert.equal(x.cpu.read(flag, 1)[0], 0);
  assert.equal(await x.f('_CFPreferencesGetAppBooleanValue', key, app, 0), 1);
  const defaults = await x.send(x.cls('NSUserDefaults'), 'standardUserDefaults');
  assert.equal(await x.f('_CFPreferencesAppSynchronize', app), await x.send(defaults, 'synchronize'));
  const any = x.read(x.data('_kCFPreferencesAnyHost')), user = x.read(x.data('_kCFPreferencesCurrentUser'));
  assert.notEqual(await x.f('_CFPreferencesCopyValue', key, app, user, any), 0);
  const keys = await x.f('_CFPreferencesCopyKeyList', app, user, any);
  assert.ok((await x.texts(keys)).includes('volume'));
  await x.f('_CFPreferencesSetAppValue', key, 0, app);
  assert.equal(await x.f('_CFPreferencesCopyAppValue', key, app), 0);
  const other = await x.str('com.other.app');
  assert.equal(await x.f('_CFPreferencesCopyAppValue', key, other), 0);
  assert.equal(await x.f('_CFPreferencesAppSynchronize', other), 0);
});

test('CFPreferences keeps other names as suites and changes several values at once', async t => {
  const x = await setup(t), app = x.read(x.data('_kCFPreferencesCurrentApplication')), suite = await x.str('group.shared');
  const any = x.read(x.data('_kCFPreferencesAnyHost')), user = x.read(x.data('_kCFPreferencesCurrentUser'));
  const [name, level, gone] = [await x.str('name'), await x.str('level'), await x.str('gone')];
  await x.f('_CFPreferencesSetAppValue', name, await x.str('Sissel'), suite);
  const shared = await x.send(await x.send(x.cls('NSUserDefaults'), 'alloc'), 'initWithSuiteName:', suite);
  assert.equal(await x.text(await x.send(shared, 'stringForKey:', name)), 'Sissel');
  assert.equal(await x.f('_CFPreferencesCopyAppValue', name, app), 0);
  await x.f('_CFPreferencesAddSuitePreferencesToApp', app, suite);
  assert.equal(await x.text(await x.f('_CFPreferencesCopyAppValue', name, app)), 'Sissel');
  await x.f('_CFPreferencesRemoveSuitePreferencesFromApp', app, suite);
  assert.equal(await x.f('_CFPreferencesCopyAppValue', name, app), 0);

  await x.f('_CFPreferencesSetAppValue', gone, await x.number(1), app);
  const values = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
  await x.send(values, 'setObject:forKey:', await x.number(3), level);
  await x.send(values, 'setObject:forKey:', await x.str('a'), name);
  await x.f('_CFPreferencesSetMultiple', values, await x.array([gone]), app, user, any);
  assert.equal(await x.f('_CFPreferencesCopyAppValue', gone, app), 0);
  const some = await x.f('_CFPreferencesCopyMultiple', await x.array([level, gone]), app, user, any);
  assert.equal(await x.send(some, 'count'), 1);
  assert.equal(await x.send(await x.send(some, 'objectForKey:', level), 'intValue'), 3);
  const all = await x.f('_CFPreferencesCopyMultiple', 0, app, user, any);
  assert.deepEqual((await x.texts(await x.send(all, 'allKeys'))).sort(), ['level', 'name']);
  assert.equal(await x.send(await x.f('_CFPreferencesCopyMultiple', 0, app, x.read(x.data('_kCFPreferencesAnyUser')), any), 'count'), 0);
  assert.deepEqual(await x.texts(await x.f('_CFPreferencesCopyApplicationList', user, any)), ['com.test.fixture', 'group.shared']);
});
