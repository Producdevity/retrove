import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {runLoops} from './run-loop-fixture.mjs';
import {withFramework} from './framework.mjs';
import {doubleWords} from '../../src/runtime/ios/abi/scalars.ts';
import {portImports} from '../../src/runtime/ios/libc/mach/port-imports.ts';

const DEFAULT = 'kCFRunLoopDefaultMode', TASK = 2;
const setup = async (t, options) => withFramework(await runLoops(t, options), 'CoreFoundationExtras');
const context = (x, info, hooks = {}) => {
  const at = x.heap.zero(20);
  x.write(at + 4, info);
  if (hooks.retain) x.write(at + 8, x.guest(hooks.retain));
  if (hooks.release) x.write(at + 12, x.guest(hooks.release));
  return at;
};
const data = async (x, text) => {
  const at = x.heap.zero(text.length + 1);
  x.cpu.write(at, new TextEncoder().encode(text));
  return x.f('_CFDataCreate', 0, at, text.length);
};
const dataText = async (x, object) => new TextDecoder().decode(x.cpu.read(await x.f('_CFDataGetBytePtr', object), await x.f('_CFDataGetLength', object)));
const schedule = async (x, port, mode = DEFAULT, family = 'MessagePort') => {
  const source = await x.f(`_CF${family}CreateRunLoopSource`, 0, port, 0);
  await x.f('_CFRunLoopAddSource', await x.loop(), source, await x.str(mode));
  return source;
};
const request = async (x, port, id, body, {seconds = 1, mode, out = 0} = {}) => {
  const reply = mode ? await x.str(mode) : 0;
  return () => x.f('_CFMessagePortSendRequest', port, id, body, ...doubleWords(1), ...doubleWords(seconds), reply, out);
};

test('message ports of one name exchange messages and replies', async t => {
  const x = await setup(t), name = await x.str('com.test.port'), seen = [], freed = x.heap.zero(4), out = x.heap.zero(4);
  assert.equal(await x.f('_CFMessagePortCreateRemote', 0, name), 0, 'no such port in any process');
  const callout = x.guest(async (port, id, body, info) => {
    seen.push([port, id, body && await dataText(x, body), info]);
    return id === 7 ? data(x, 'pong') : 0;
  });
  const hooks = [], local = await x.f('_CFMessagePortCreateLocal', 0, name, callout, context(x, 0x77, {retain: info => {hooks.push('retain'); return info;}, release: () => {hooks.push('release');}}), freed);
  assert.equal(x.read(freed) & 0xff, 0);
  assert.equal(await x.f('_CFMessagePortCreateLocal', 0, name, 1, 0, freed), local, 'the name has one local port');
  assert.equal(x.read(freed) & 0xff, 1);
  const remote = await x.f('_CFMessagePortCreateRemote', 0, name);
  assert.deepEqual([await x.f('_CFMessagePortIsRemote', local), await x.f('_CFMessagePortIsRemote', remote)], [0, 1]);
  assert.equal(await x.text(await x.f('_CFMessagePortGetName', remote)), 'com.test.port');
  assert.equal(await x.f('_CFGetTypeID', remote), await x.f('_CFMessagePortGetTypeID'));
  assert.equal(await x.f('_CFMessagePortCreateRunLoopSource', 0, remote, 0), 0, 'only a local port receives');
  await schedule(x, local);

  assert.equal(await (await request(x, remote, 3, await data(x, 'ping')))(), 0);
  assert.deepEqual(seen, [], 'delivered by the run loop');
  assert.equal(await x.run(0.1, DEFAULT, 1), 4);
  assert.deepEqual(seen, [[local, 3, 'ping', 0x77]]);

  assert.equal(await x.settle(await request(x, remote, 7, 0, {mode: DEFAULT, out})), 0);
  assert.deepEqual(seen[1], [local, 7, 0, 0x77]);
  assert.equal(await dataText(x, x.read(out)), 'pong');
  assert.equal(await x.settle(await request(x, remote, 8, 0, {mode: DEFAULT, out})), 0);
  assert.equal(x.read(out), 0, 'an answer without data');
  assert.equal(await x.settle(await request(x, remote, 7, 0, {mode: 'Other', seconds: 0.05, out})), -2, 'the receiver is not in that mode');

  const told = [];
  await x.f('_CFMessagePortSetInvalidationCallBack', remote, x.guest(port => {told.push(port);}));
  await x.f('_CFMessagePortInvalidate', local);
  assert.deepEqual([await x.f('_CFMessagePortIsValid', local), await x.f('_CFMessagePortIsValid', remote)], [0, 0]);
  assert.deepEqual(told, [remote]);
  assert.deepEqual(hooks, ['retain', 'release']);
  assert.equal(await (await request(x, remote, 1, 0))(), -3);
  assert.equal(await x.f('_CFMessagePortCreateRemote', 0, name), 0);
});

test('a request waits on its thread for the answer of another', async t => {
  const x = await setup(t), name = await x.str('answers'), out = x.heap.zero(4);
  const local = await x.f('_CFMessagePortCreateLocal', 0, name, x.guest(() => data(x, 'done')), 0, 0);
  await schedule(x, local);
  const remote = await x.f('_CFMessagePortCreateRemote', 0, name);
  const send = await request(x, remote, 1, 0, {mode: 'Waiting', out});
  const parked = await x.on(2, send);
  assert.equal(parked.again, true);
  assert.equal(Math.round(parked.wait.until - performance.now()), 1000, 'the thread wakes when the time is up');
  assert.equal(parked.wait(), undefined);
  assert.equal(await x.run(0.1, DEFAULT, 1), 4);
  assert.equal(parked.wait(), remote, 'the call is made again with its first argument');
  assert.equal(await x.on(2, send), 0);
  assert.equal(await dataText(x, x.read(out)), 'done');

  const late = await x.on(2, send);
  await x.f('_CFMessagePortInvalidate', local);
  assert.equal(late.wait(), remote);
  assert.equal(await x.on(2, send), -5, 'the port went away');
});

test('the info of a port stays until the callout that uses it returns', async t => {
  const x = await setup(t), name = await x.str('ends'), log = [];
  const callout = x.guest(async port => { await x.f('_CFMessagePortInvalidate', port); log.push('returns'); });
  const local = await x.f('_CFMessagePortCreateLocal', 0, name, callout, context(x, 5, {retain: info => info, release: () => {log.push('release');}}), 0);
  await schedule(x, local);
  await (await request(x, await x.f('_CFMessagePortCreateRemote', 0, name), 1, 0))();
  await x.run(0.1, DEFAULT, 1);
  assert.deepEqual(log, ['returns', 'release']);
});

test('threads that create a port of one name at once share it', async t => {
  const x = await setup(t), name = await x.str('shared'), log = [], release = info => {log.push(info);};
  let first;
  const waits = context(x, 1, {release, retain: async info => { first = await x.f('_CFMessagePortCreateLocal', 0, name, 0, context(x, 2, {release}), 0); return info; }});
  assert.equal(await x.f('_CFMessagePortCreateLocal', 0, name, 0, waits, 0), first);
  assert.deepEqual(log, [1]);
});

test('a message port can be renamed and deliver to a dispatch queue', async t => {
  const x = await setup(t), seen = [];
  const local = await x.f('_CFMessagePortCreateLocal', 0, 0, x.guest((_port, id) => {seen.push(id);}), 0, 0);
  assert.equal(await x.f('_CFMessagePortGetName', local), 0);
  const other = await x.f('_CFMessagePortCreateLocal', 0, await x.str('taken'), 0, 0, 0);
  assert.equal(await x.f('_CFMessagePortSetName', local, await x.str('taken')), 0);
  assert.equal(await x.f('_CFMessagePortSetName', local, await x.str('free')), 1);
  assert.ok(await x.f('_CFMessagePortCreateRemote', 0, await x.str('free')));
  await x.f('_CFMessagePortSetDispatchQueue', local, x.dispatch.data.get('__dispatch_main_q'));
  assert.equal(await x.f('_CFMessagePortCreateRunLoopSource', 0, local, 0), 0, 'the queue has it');
  await (await request(x, local, 5, 0))();
  await x.dispatch.pollMain();
  assert.deepEqual(seen, [5]);
  await x.f('_CFRelease', other);
  assert.equal(await x.f('_CFMessagePortCreateRemote', 0, await x.str('taken')), 0);
});

test('CFMachPort calls back with the messages of its Mach port', async t => {
  let mach;
  const x = await setup(t, {system: cpu => (mach = portImports(cpu).imports)}), freed = x.heap.zero(4), seen = [];
  const callout = x.guest((port, message, size, info) => {seen.push([port, size, x.read(message + 20), x.read(message + 24), info]);});
  const port = await x.f('_CFMachPortCreate', 0, callout, context(x, 9), freed), name = await x.f('_CFMachPortGetPort', port);
  assert.ok(name);
  assert.equal(await x.f('_CFMachPortCreateWithPort', 0, name, 0, 0, freed), port);
  assert.equal(x.read(freed) & 0xff, 1);
  assert.equal(await x.send(port, 'machPort'), name);
  assert.equal(await x.f('_CFGetTypeID', port), await x.f('_CFMachPortGetTypeID'));
  await schedule(x, port, DEFAULT, 'MachPort');
  assert.equal(await x.run(0.01, DEFAULT, 1), 3, 'nothing arrived');
  const send = id => {
    const at = x.heap.zero(28);
    [19, 28, name, 0, 0, id, id * 2].forEach((word, index) => x.write(at + index * 4, word));
    return mach._mach_msg(index => [at, 1, 28, 0, 0, 0, 0][index]);
  };
  assert.deepEqual([send(5), send(6)], [0, 0]);
  await x.run(0.05);
  assert.deepEqual(seen, [[port, 28, 5, 10, 9], [port, 28, 6, 12, 9]]);
  const told = [];
  await x.f('_CFMachPortSetInvalidationCallBack', port, x.guest((_port, info) => {told.push(info);}));
  mach._mach_port_destroy(index => [TASK, name][index]);
  assert.equal(await x.f('_CFMachPortIsValid', port), 0);
  await x.f('_CFMachPortInvalidate', port);
  assert.deepEqual(told, [9]);
  assert.equal(await x.f('_CFMachPortCreateWithPort', 0, 0x999, 0, 0, 0), 0);
});
