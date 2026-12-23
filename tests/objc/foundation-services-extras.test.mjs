import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {serviceApp} from './service-app.mjs';

const make = async (x, name, initializer = 'init', ...args) => x.send(await x.send(x.cls(name), 'alloc'), initializer, ...args);

test('a Bonjour browser searches, finds no service and stops', async t => {
  const selectors = ['netServiceBrowserWillSearch:', 'netServiceBrowserDidStopSearch:', 'netServiceBrowser:didFindService:moreComing:'];
  const x = await serviceApp(t, selectors), browser = await x.make('NSNetServiceBrowser');
  await x.send(browser, 'setDelegate:', x.state.observer);
  await x.send(browser, 'searchForServicesOfType:inDomain:', await x.str('_game._tcp'), await x.str(''));
  await x.turn();
  await x.send(browser, 'stop');
  await x.turn();
  assert.deepEqual(x.calls.map(([pc]) => pc), [x.selectorFor(0), x.selectorFor(1)]);
});
test('a net service record goes to a dictionary and back', async t => {
  const x = await fixture(t), v = guestValues(x), service = x.cls('NSNetService');
  const fields = await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', await v.str('4'), await v.str('players'));
  const record = await x.send(service, 'dataFromTXTRecordDictionary:', fields);
  const back = await x.send(service, 'dictionaryFromTXTRecordData:', record);
  const value = await x.send(back, 'objectForKey:', await v.str('players'));
  assert.deepEqual([...v.bytes(await x.send(value, 'bytes'), await x.send(value, 'length'))], [...'4'].map(c => c.charCodeAt(0)));
});
test('credential storage lists and removes the credentials of a space', async t => {
  const x = await fixture(t), v = guestValues(x), storage = await x.send(x.cls('NSURLCredentialStorage'), 'sharedCredentialStorage');
  const space = await make(x, 'NSURLProtectionSpace', 'initWithHost:port:protocol:realm:authenticationMethod:', await v.str('example.invalid'), 443, await v.str('https'), 0, 0);
  const credential = await x.send(x.cls('NSURLCredential'), 'credentialWithUser:password:persistence:', await v.str('ada'), await v.str('pw'), 1);
  assert.equal(await x.send(storage, 'credentialsForProtectionSpace:', space), 0);
  await x.send(storage, 'setCredential:forProtectionSpace:', credential, space);
  const users = await x.send(storage, 'credentialsForProtectionSpace:', space);
  assert.equal(await x.send(users, 'objectForKey:', await v.str('ada')), credential);
  assert.equal(await x.send(await x.send(storage, 'allCredentials'), 'count'), 1);
  await x.send(storage, 'removeCredential:forProtectionSpace:', credential, space);
  assert.equal(await x.send(storage, 'credentialsForProtectionSpace:', space), 0);
});
test('JSON and property lists go through streams', async t => {
  const x = await fixture(t), v = guestValues(x), list = await v.array([await v.str('a')]);
  const text = '["a"]', at = x.heap.string(text);
  const input = await x.send(x.cls('NSInputStream'), 'inputStreamWithData:', await x.send(x.cls('NSData'), 'dataWithBytes:length:', at, text.length));
  await x.send(input, 'open');
  assert.deepEqual(await v.texts(await x.send(x.cls('NSJSONSerialization'), 'JSONObjectWithStream:options:error:', input, 0, 0)), ['a']);
  const output = await x.send(x.cls('NSOutputStream'), 'outputStreamToMemory');
  await x.send(output, 'open');
  assert.equal(await x.send(x.cls('NSJSONSerialization'), 'writeJSONObject:toStream:options:error:', list, output, 0, 0), text.length);
  const written = await x.send(output, 'propertyForKey:', x.read(x.objc.resolveData('_NSStreamDataWrittenToMemoryStreamKey')));
  assert.equal(new TextDecoder().decode(v.bytes(await x.send(written, 'bytes'), await x.send(written, 'length'))), text);
});
test('index paths take and give arrays of indexes', async t => {
  const x = await fixture(t), at = x.heap.zero(12);
  [4, 5, 6].forEach((value, index) => x.write(at + index * 4, value));
  const path = await x.send(x.cls('NSIndexPath'), 'indexPathWithIndexes:length:', at, 3), out = x.heap.zero(12);
  assert.equal(await x.send(path, 'length'), 3);
  await x.send(path, 'getIndexes:', out);
  assert.deepEqual([0, 4, 8].map(offset => x.read(out + offset)), [4, 5, 6]);
});
test('a plain NSCoder raises for keyed values and repeats a value for an array', async t => {
  const seen = [];
  const x = await fixture(t, (pc, args) => { seen.push(args[3]); return 0; });
  const cls = x.instance('Coder', [['encodeValueOfObjCType:at:', 0x7400]], [], x.cls('NSCoder'));
  x.install({__objc_classlist: [cls]});
  const coder = await x.send(cls, 'new'), values = x.heap.zero(12);
  await x.send(coder, 'encodeArrayOfObjCType:count:at:', x.heap.string('i'), 3, values);
  assert.deepEqual(seen, [values, values + 4, values + 8]);
  await x.send(coder, 'encodeValuesOfObjCTypes:', x.heap.string('if'), values, values + 8);
  assert.deepEqual(seen.slice(3), [values, values + 8]);
  await assert.rejects(x.send(coder, 'encodeInt:forKey:', 1, 0), /only defined for abstract class/);
});
