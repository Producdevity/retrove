import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {readString} from '../../src/runtime/memory/guest-memory.ts';

const KEY = 'bioshock.preferences.com.test.fixture.cloud-store';
async function store(t, saved = new Map()) {
  vi.stubGlobal('localStorage', {getItem:key => saved.get(key) ?? null, setItem:(key, value) => saved.set(key, value)});
  t.onTestFinished(() => vi.unstubAllGlobals());
  const x = await fixture(t), string = value => x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string(value));
  const cloud = await x.send(x.cls('NSUbiquitousKeyValueStore'), 'defaultStore');
  return {...x, saved, string, cloud, text:async pointer => readString(x.cpu, await x.send(pointer, 'UTF8String'))};
}

test('NSUbiquitousKeyValueStore keeps data, 64-bit numbers and strings between launches', async t => {
  const first = await store(t), source = first.heap.alloc(3);
  first.cpu.write(source, Uint8Array.of(7,8,9));
  await first.send(first.cloud, 'setData:forKey:', await first.send(first.cls('NSData'), 'dataWithBytes:length:', source, 3), await first.string('save'));
  await first.send(first.cloud, 'setLongLong:forKey:', 0xfffffffb, 0xffffffff, await first.string('score'));
  await first.send(first.cloud, 'setString:forKey:', await first.string('Sissel'), await first.string('name'));
  assert.equal(await first.send(first.cloud, 'synchronize'), 1);
  assert.deepEqual([...first.saved.keys()], [KEY]);

  const second = await store(t, first.saved);
  const data = await second.send(second.cloud, 'dataForKey:', await second.string('save'));
  assert.deepEqual([...second.cpu.read(await second.send(data, 'bytes'), 3)], [7,8,9]);
  assert.equal(await second.send(second.cloud, 'longLongForKey:', await second.string('score')), BigInt.asUintN(64, -5n));
  assert.equal(await second.text(await second.send(second.cloud, 'stringForKey:', await second.string('name'))), 'Sissel');
  await second.send(second.cloud, 'removeObjectForKey:', await second.string('name'));
  assert.equal(await second.send(second.cloud, 'objectForKey:', await second.string('name')), 0);
});
test('cloud values stay apart from NSUserDefaults', async t => {
  const x = await store(t), defaults = await x.send(x.cls('NSUserDefaults'), 'standardUserDefaults');
  await x.send(x.cloud, 'setBool:forKey:', 1, await x.string('seen'));
  assert.equal(await x.send(x.cloud, 'boolForKey:', await x.string('seen')), 1);
  assert.equal(await x.send(defaults, 'boolForKey:', await x.string('seen')), 0);
});
test('a stored value keeps its object until its key changes', async t => {
  const x = await store(t), defaults = await x.send(x.cls('NSUserDefaults'), 'standardUserDefaults'), key = await x.string('name');
  await x.send(key, 'retain');
  const read = async selector => {
    const pool = await x.send(x.cls('NSAutoreleasePool'), 'new'), value = await x.send(defaults, selector, key);
    await x.send(pool, 'drain');
    return value;
  };
  await x.send(defaults, 'setObject:forKey:', await x.string('Retro'), key);
  const name = await read('stringForKey:');
  assert.equal(await x.text(name), 'Retro');
  assert.equal(await read('objectForKey:'), name);
  await x.send(defaults, 'setObject:forKey:', await x.string('Retro'), key);
  assert.equal(await read('stringForKey:'), name);
  await x.send(defaults, 'setObject:forKey:', await x.string('Doodler'), key);
  assert.equal(await x.text(await read('stringForKey:')), 'Doodler');
  await x.send(defaults, 'removeObjectForKey:', key);
  assert.equal(await read('stringForKey:'), 0);
});
