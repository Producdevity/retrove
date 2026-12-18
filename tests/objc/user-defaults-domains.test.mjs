import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

async function setup(t, saved = new Map(), call = () => {}) {
  vi.stubGlobal('localStorage', {getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value)});
  t.onTestFinished(() => vi.unstubAllGlobals());
  const x = await fixture(t, call), values = guestValues(x);
  const defaults = await x.send(x.cls('NSUserDefaults'), 'standardUserDefaults');
  return {x, saved, defaults, ...values};
}
const suiteKey = name => `bioshock.preferences.com.test.fixture.suite.${name}`;

test('suites keep their own values, survive reloads and join the search list on request', async t => {
  const a = await setup(t), {x, str, text} = a;
  const suite = await x.send(await x.send(x.cls('NSUserDefaults'), 'alloc'), 'initWithSuiteName:', await str('group.shared'));
  await x.send(suite, 'setObject:forKey:', await str('Sissel'), await str('name'));
  assert.equal(await text(await x.send(suite, 'stringForKey:', await str('name'))), 'Sissel');
  assert.equal(await x.send(a.defaults, 'objectForKey:', await str('name')), 0);
  assert.deepEqual(JSON.parse(a.saved.get(suiteKey('group.shared'))), {name: 'Sissel'});
  await x.send(a.defaults, 'addSuiteNamed:', await str('group.shared'));
  assert.equal(await text(await x.send(a.defaults, 'stringForKey:', await str('name'))), 'Sissel');
  await x.send(a.defaults, 'removeSuiteNamed:', await str('group.shared'));
  assert.equal(await x.send(a.defaults, 'objectForKey:', await str('name')), 0);

  const b = await setup(t, a.saved), again = await b.x.send(await b.x.send(b.x.cls('NSUserDefaults'), 'alloc'), 'initWithSuiteName:', await b.str('group.shared'));
  assert.equal(await b.text(await b.x.send(again, 'stringForKey:', await b.str('name'))), 'Sissel');
  assert.deepEqual(await b.texts(await b.x.send(b.defaults, 'persistentDomainNames')), ['com.test.fixture', 'NSGlobalDomain', 'group.shared']);
});

test('persistent domains can be replaced and removed by name', async t => {
  const {x, str, text, defaults, saved} = await setup(t);
  const entry = await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', await str('on'), await str('mode'));
  await x.send(defaults, 'setPersistentDomain:forName:', entry, await str('other'));
  assert.deepEqual(JSON.parse(saved.get(suiteKey('other'))), {mode: 'on'});
  const read = await x.send(defaults, 'persistentDomainForName:', await str('other'));
  assert.equal(await text(await x.send(read, 'objectForKey:', await str('mode'))), 'on');
  await x.send(defaults, 'removePersistentDomainForName:', await str('other'));
  assert.equal(await x.send(defaults, 'persistentDomainForName:', await str('other')), 0);
  assert.deepEqual(await x.send(defaults, 'persistentDomainNames').then(names => x.send(names, 'count')), 2);
  await x.send(defaults, 'setObject:forKey:', await str('v'), await str('k'));
  await x.send(defaults, 'removePersistentDomainForName:', await str('com.test.fixture'));
  assert.equal(await x.send(defaults, 'objectForKey:', await str('k')), 0);
});

test('volatile domains are searched after the persistent one', async t => {
  const {x, str, text, defaults} = await setup(t);
  const entry = await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', await str('temp'), await str('level'));
  await x.send(defaults, 'setVolatileDomain:forName:', entry, await str('custom'));
  assert.equal(await text(await x.send(defaults, 'stringForKey:', await str('level'))), 'temp');
  assert.deepEqual(await x.send(defaults, 'volatileDomainNames').then(names => (async () => (await x.send(names, 'count')))()), 1);
  await x.send(defaults, 'setObject:forKey:', await str('saved'), await str('level'));
  assert.equal(await text(await x.send(defaults, 'stringForKey:', await str('level'))), 'saved');
  await x.send(defaults, 'removeVolatileDomainForName:', await str('custom'));
  assert.equal(await x.send(defaults, 'volatileDomainForName:', await str('custom')), 0);
});

test('URLs round trip: file URLs as paths, others as their address', async t => {
  const {x, str, text, defaults, saved} = await setup(t), URL = x.cls('NSURL');
  await x.send(defaults, 'setURL:forKey:', await x.send(URL, 'fileURLWithPath:isDirectory:', await str('/Documents/a.txt'), 0), await str('file'));
  await x.send(defaults, 'setURL:forKey:', await x.send(URL, 'URLWithString:', await str('http://example.com/a?b=1')), await str('web'));
  assert.equal(JSON.parse([...saved.values()][0]).file, '/Documents/a.txt');
  assert.equal(await text(await x.send(await x.send(defaults, 'URLForKey:', await str('file')), 'path')), '/Documents/a.txt');
  assert.equal(await text(await x.send(await x.send(defaults, 'URLForKey:', await str('web')), 'absoluteString')), 'http://example.com/a?b=1');
  assert.equal(await x.send(defaults, 'URLForKey:', await str('missing')), 0);
  await x.send(defaults, 'setURL:forKey:', 0, await str('web'));
  assert.equal(await x.send(defaults, 'URLForKey:', await str('web')), 0);
});

test('changing a value posts NSUserDefaultsDidChangeNotification with the defaults as object', async t => {
  const seen = [];
  const a = await setup(t, new Map(), (pc, args) => { if (pc === 0x7100) seen.push(args); });
  const {x, str, text, defaults} = a;
  const klass = x.instance('DefaultsObserver', [['changed:', 0x7100]]);
  x.install({__objc_classlist: [klass]});
  const observer = await x.send(klass, 'alloc'), center = await x.send(x.cls('NSNotificationCenter'), 'defaultCenter');
  await x.send(center, 'addObserver:selector:name:object:', observer, x.sel('changed:'), await str('NSUserDefaultsDidChangeNotification'), 0);
  await x.send(defaults, 'setInteger:forKey:', 5, await str('score'));
  await x.send(defaults, 'removeObjectForKey:', await str('score'));
  assert.equal(seen.length, 2);
  assert.equal(await x.send(seen[0][2], 'object'), defaults);
  assert.equal(await text(await x.send(seen[0][2], 'name')), 'NSUserDefaultsDidChangeNotification');
});

test('resetStandardUserDefaults saves and reloads, and nothing is forced by management', async t => {
  const {x, str, defaults} = await setup(t);
  await x.send(defaults, 'setObject:forKey:', await str('v'), await str('k'));
  await x.send(x.cls('NSUserDefaults'), 'resetStandardUserDefaults');
  assert.ok(await x.send(defaults, 'objectForKey:', await str('k')));
  assert.equal(await x.send(defaults, 'objectIsForcedForKey:', await str('k')), 0);
});
