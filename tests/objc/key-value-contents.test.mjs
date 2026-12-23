import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

/** An app object with a setter for each type. */
async function app(t) {
  const calls = [], base = await fixture(t, async (_, args) => { calls.push(args.slice(2)); return 0; });
  const x = {...base, ...guestValues(base)};
  const types = {Level: 'i', Speed: 'f', Score: 'q', Lives: 'I', Flag: 'c'};
  const cls = x.instance('Pad', Object.entries(types).map(([key, type], k) => [`set${key}:`, 0x9000 + 16 * k, `v12@0:4${type}8`]));
  x.install({__objc_classlist: [cls]});
  const pad = await x.send(await x.send(cls, 'alloc'), 'init');
  return {...x, calls, pad, set: async (value, key) => x.send(pad, 'setValue:forKey:', value, await x.str(key))};
}
const unwinds = result => typeof result === 'object' && result !== null;

test('key-value coding asks a string for the number a scalar setter takes', async t => {
  const x = await app(t);
  await x.set(await x.str('12'), 'level');
  await x.set(await x.str('0.5'), 'speed');
  await x.set(await x.str('4294967298'), 'score');
  assert.deepEqual(x.calls.map(([low, high], k) => k === 2 ? [low, high] : low), [12, 0x3f000000, [2, 1]]);
});

test('key-value coding raises for what a string cannot give, as an NSString has no charValue', async t => {
  const x = await app(t);
  for (const key of ['lives', 'flag']) {
    const outcome = await x.set(await x.str('1'), key).then(result => unwinds(result), () => true);
    assert.equal(outcome, true, key);
  }
  assert.deepEqual(x.calls, []);
});

test('setting a number through its setter makes no guest objects', async t => {
  const x = await app(t), value = await x.number(3), key = await x.str('level'), selector = x.sel('setValue:forKey:');
  const set = () => x.objc.funcs._objc_msgSend(i => [x.pad, selector, value, key][i] ?? 0);
  await set();
  const allocated = vi.spyOn(x.heap, 'alloc');
  await set();
  assert.equal(allocated.mock.calls.length, 0);
  assert.equal(x.calls.length, 2);
});

test('formatting an object with no description of its own needs no message', async t => {
  const x = await app(t), object = await x.send(await x.send(x.cls('NSObject'), 'alloc'), 'init');
  const words = [x.cls('NSString'), x.sel('stringWithFormat:'), await x.str('<%@>'), object];
  const formatted = x.objc.funcs._objc_msgSend(i => words[i] ?? 0);
  assert.equal(typeof formatted, 'number', 'answered at once');
  assert.equal(await x.text(formatted), `<<NSObject: 0x${object.toString(16)}>>`);
});
