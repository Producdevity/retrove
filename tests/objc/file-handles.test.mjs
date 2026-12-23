import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {write32} from '../../src/runtime/memory/guest-memory.ts';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {LoopbackNetwork, LoopbackSocket} from '../../src/runtime/ios/libc/loopback-network.ts';
import {networkImports} from '../../src/runtime/ios/libc/network.ts';
import {selectSockets} from '../../src/runtime/ios/libc/network-select.ts';
import {memoryStorage} from '../memory-storage.mjs';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

const Observer = 0x8210, Block = 0x8310, Callout = 0x8410, Retain = 0x8418, Release = 0x8420, Gate = 0x7100;
const socketAddress = port => Uint8Array.of(16, 2, port >> 8, port & 255, 127, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0);

/** Foundation over real descriptors; `threads` holds each worker the runtime started. */
async function setup(t) {
  const seen = [], threads = [], gates = [], callouts = [];
  let files, funcs, table;
  const x = await fixture(t, async (pc, args) => {
    if (pc === Observer) {
      const info = await x.send(args[2], 'userInfo');
      seen.push({name: await v.text(await x.send(args[2], 'name')), object: await x.send(args[2], 'object'), info});
    }
    if ([Callout, Retain, Release].includes(pc)) callouts.push([pc, ...args]);
    return pc === Retain ? args[0] : 0;
  }, new Map(), (cpu, heap) => {
    const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
    files = fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage());
    table = {
      get: fd => { const file = files.descriptors.get(fd); return file && {...(file.device instanceof LoopbackSocket ? {device: file.device} : {}), readiness: file.device, nonblocking: file.nonblocking}; },
      exists: fd => files.descriptors.exists(fd), install: device => files.descriptors.install(device), close: fd => files.descriptors.close(fd),
    };
    funcs = {...files, ...networkImports(cpu, heap, () => errno, table), ___error: () => errno};
    return {
      sys: {funcs, device: fd => files.descriptors.get(fd)?.device},
      hostGate: (_, fn) => { gates.push(fn); return Gate + gates.length * 4; },
      threads: {funcs: {_pthread_self: () => 2}, spawnDetached: (entry, args, exited) => { threads.push({entry, args, exited}); return threads.length; }},
    };
  });
  const v = guestValues(x);
  x.objc.setDispatch({copy: async block => block, release: async () => {}});
  const libc = (name, ...args) => funcs[name](index => args[index] ?? 0);
  const data = text => x.send(x.cls('NSData'), 'dataWithBytes:length:', x.heap.string(text), text.length);
  const contents = async pointer => String.fromCharCode(...v.bytes(await x.send(pointer, 'bytes'), await x.send(pointer, 'length')));
  const pipe = async () => {
    const made = await x.send(x.cls('NSPipe'), 'pipe');
    return [await x.send(made, 'fileHandleForReading'), await x.send(made, 'fileHandleForWriting')];
  };
  const loop = await x.send(x.cls('NSRunLoop'), 'currentRunLoop');
  const run = async (mode = 'kCFRunLoopDefaultMode') => x.send(loop, 'runMode:beforeDate:', await v.str(mode), await x.send(x.cls('NSDate'), 'distantFuture'));
  const observe = async name => {
    const cls = x.instance('HandleObserver', [['heard:', Observer]]);
    x.install({'__objc_classlist': [cls]});
    await x.send(await x.send(x.cls('NSNotificationCenter'), 'defaultCenter'), 'addObserver:selector:name:object:', await x.send(cls, 'new'), x.sel('heard:'), await v.str(name), 0);
  };
  const item = async (info, key) => x.send(info, 'objectForKey:', x.read(x.objc.resolveData(`_NSFileHandleNotification${key}Item`)));
  return {...x, ...v, seen, callouts, threads, gates, libc, table, data, contents, pipe, run, observe, item};
}

test('a pipe hands over what was written, waits while it is empty and ends when the writer closes', async t => {
  const x = await setup(t), [reading, writing] = await x.pipe();
  await x.send(writing, 'writeData:', await x.data('hello world'));
  assert.equal(await x.contents(await x.send(reading, 'readDataOfLength:', 5)), 'hello');
  assert.equal(await x.contents(await x.send(reading, 'availableData')), ' world');
  const waiting = await x.send(reading, 'availableData');
  assert.equal(waiting.wait(), undefined);
  await x.send(writing, 'writeData:', await x.data('late'));
  assert.equal(await x.contents(waiting.wait()), 'late');
  const rest = await x.send(reading, 'readDataToEndOfFile');
  await x.send(writing, 'writeData:', await x.data('a'));
  assert.equal(rest.wait(), undefined);
  await x.send(writing, 'writeData:', await x.data('b'));
  await x.send(writing, 'closeFile');
  assert.equal(await x.contents(rest.wait()), 'ab');
  assert.equal(await x.send(await x.send(reading, 'availableData'), 'length'), 0);
});

test('a writer waits for room in a full pipe and fails once nobody reads', async t => {
  const x = await setup(t), [reading, writing] = await x.pipe(), size = 100000;
  const big = await x.send(x.cls('NSMutableData'), 'dataWithLength:', size);
  const waiting = await x.send(writing, 'writeData:', big);
  assert.equal(waiting.wait(), undefined);
  assert.equal(await x.send(await x.send(reading, 'readDataOfLength:', 65536), 'length'), 65536);
  assert.equal(waiting.wait(), 0);
  assert.equal(await x.send(await x.send(reading, 'availableData'), 'length'), size - 65536);
  await x.send(reading, 'closeFile');
  await assert.rejects(x.send(writing, 'writeData:', await x.data('x')));
});

test('pipe descriptors report EAGAIN, wrong ends and readiness as Darwin does', async t => {
  const x = await setup(t), ends = x.heap.zero(8), buffer = x.heap.zero(16);
  const errno = async () => x.read(await x.libc('___error'));
  assert.equal(await x.libc('_pipe', ends), 0);
  const [reading, writing] = [x.read(ends), x.read(ends + 4)];
  const nonblocking = 4, setFlags = 4;
  await x.libc('_fcntl', reading, setFlags, nonblocking);
  assert.equal(await x.libc('_read', reading, buffer, 4), -1);
  assert.equal(await errno(), 35);
  assert.equal(await x.libc('_write', reading, buffer, 4), -1);
  assert.equal(await errno(), 9);
  assert.equal(await x.libc('_lseek', reading, 0, 0, 0), -1n);
  assert.equal(await errno(), 29);
  const network = new LoopbackNetwork(x.cpu, await x.libc('___error'), x.table), set = x.heap.zero(32), timeout = x.heap.zero(8);
  const readable = () => { x.write(set, 1 << reading); return selectSockets(x.cpu, network, index => [reading + 1, set, 0, 0, timeout][index]); };
  assert.equal(readable(), 0);
  await x.libc('_write', writing, buffer, 4);
  assert.equal(readable(), 1);
});

test('a background read notifies once, on its run loop and in its modes, with the bytes that arrived', async t => {
  const x = await setup(t), [reading, writing] = await x.pipe();
  await x.observe('NSFileHandleReadCompletionNotification');
  await x.send(reading, 'readInBackgroundAndNotifyForModes:', await x.array([await x.str('Custom')]));
  assert.equal(await x.run(), 0);
  const waiting = await x.run('Custom');
  assert.equal(waiting.wait(), undefined);
  await x.send(writing, 'writeData:', await x.data('news'));
  assert.equal(await x.run(), 0);
  assert.equal(waiting.again, true);
  assert.notEqual(waiting.wait(), undefined);
  assert.equal(await x.run('Custom'), 1);
  assert.equal(x.seen.length, 1);
  assert.equal(x.seen[0].object, reading);
  assert.equal(await x.contents(await x.item(x.seen[0].info, 'Data')), 'news');
  assert.equal(await x.run('Custom'), 0);
  await x.send(reading, 'readInBackgroundAndNotify');
  await assert.rejects(x.send(reading, 'waitForDataInBackgroundAndNotify'));
  await x.send(reading, 'closeFile');
  assert.equal(await x.run(), 0);
});

test('reading to the end notifies when the writer closes and waiting for data leaves it unread', async t => {
  const x = await setup(t), [reading, writing] = await x.pipe();
  await x.observe('NSFileHandleReadToEndOfFileCompletionNotification');
  await x.send(reading, 'readToEndOfFileInBackgroundAndNotify');
  await x.send(writing, 'writeData:', await x.data('one '));
  await x.run();
  await x.send(writing, 'writeData:', await x.data('two'));
  await x.run();
  assert.equal(x.seen.length, 0);
  await x.send(writing, 'closeFile');
  assert.equal(await x.run(), 1);
  assert.equal(await x.contents(await x.item(x.seen[0].info, 'Data')), 'one two');
});

test('a socket handle accepts a connection in the background', async t => {
  const x = await setup(t), port = 5000, at = x.heap.zero(16);
  x.cpu.write(at, socketAddress(port));
  const [server, client] = [await x.libc('_socket', 2, 1, 0), await x.libc('_socket', 2, 1, 0)];
  assert.equal(await x.libc('_bind', server, at, 16), 0);
  await x.libc('_listen', server, 1);
  const handle = await x.send(await x.send(x.cls('NSFileHandle'), 'alloc'), 'initWithFileDescriptor:', server);
  await x.observe('NSFileHandleConnectionAcceptedNotification');
  await x.send(handle, 'acceptConnectionInBackgroundAndNotify');
  assert.equal(await x.libc('_connect', client, at, 16), 0);
  assert.equal(await x.run(), 1);
  const accepted = await x.item(x.seen[0].info, 'FileHandle');
  await x.libc('_send', client, x.heap.string('hi'), 2, 0);
  assert.equal(await x.contents(await x.send(accepted, 'availableData')), 'hi');
});

test('a readability handler runs on a thread each time data arrives until it is removed', async t => {
  const x = await setup(t), [reading, writing] = await x.pipe(), block = x.heap.zero(20);
  write32(x.cpu, block + 12, Block);
  await x.send(reading, 'setReadabilityHandler:', block);
  assert.equal(await x.send(reading, 'readabilityHandler'), block);
  const wait = thread => x.gates[(thread.entry - Gate) / 4 - 1](index => thread.args[index]);
  const parked = wait(x.threads[0]);
  assert.equal(parked.wait(), undefined);
  await x.send(writing, 'writeData:', await x.data('go'));
  assert.equal(parked.wait(), 0);
  await x.threads[0].exited();
  assert.deepEqual([x.threads[1].entry, x.threads[1].args], [Block, [block, reading]]);
  assert.equal(await x.contents(await x.send(reading, 'availableData')), 'go');
  await x.threads[1].exited();
  const again = wait(x.threads[2]);
  assert.equal(again.wait(), undefined);
  await x.send(reading, 'setReadabilityHandler:', 0);
  assert.equal(again.wait(), 0);
  await x.threads[2].exited();
  assert.equal(x.threads.length, 3);
  assert.equal(await x.send(reading, 'readabilityHandler'), 0);
});

test('CFFileDescriptor calls back once per enabled type when its descriptor is ready', async t => {
  const x = await setup(t), ends = x.heap.zero(8), context = x.heap.zero(20), Info = 0x1234, Read = 1, Write = 2;
  await x.libc('_pipe', ends);
  const [reading, writing] = [x.read(ends), x.read(ends + 4)];
  x.write(context + 4, Info); x.write(context + 8, Retain); x.write(context + 12, Release);
  assert.equal(await x.f('_CFFileDescriptorCreate', 0, 99, 0, Callout, context), 0);
  const watched = await x.f('_CFFileDescriptorCreate', 0, reading, 1, Callout, context);
  assert.deepEqual(x.callouts.splice(0).map(call => call.slice(0, 2)), [[Retain, Info]]);
  assert.equal(await x.f('_CFGetTypeID', watched), await x.f('_CFFileDescriptorGetTypeID'));
  assert.equal(await x.f('_CFFileDescriptorGetNativeDescriptor', watched), reading);
  const copy = x.heap.zero(20);
  await x.f('_CFFileDescriptorGetContext', watched, copy);
  assert.equal(x.read(copy + 4), Info);
  const source = await x.f('_CFFileDescriptorCreateRunLoopSource', 0, watched, 0);
  await x.f('_CFRunLoopAddSource', await x.f('_CFRunLoopGetCurrent'), source, await x.str('kCFRunLoopDefaultMode'));
  await x.f('_CFRelease', source);
  const turn = async () => { await x.f('_CFRunLoopRunInMode', await x.str('kCFRunLoopDefaultMode'), 0, 0, 0); return x.callouts.splice(0).map(call => call.slice(0, 4)); };
  await x.libc('_write', writing, x.heap.string('ab'), 1);
  assert.deepEqual(await turn(), []);
  await x.f('_CFFileDescriptorEnableCallBacks', watched, Read);
  assert.deepEqual(await turn(), [[Callout, watched, Read, Info]]);
  assert.deepEqual(await turn(), []);
  await x.libc('_read', reading, x.heap.zero(4), 1);
  await x.f('_CFFileDescriptorEnableCallBacks', watched, Read);
  assert.deepEqual(await turn(), []);
  await x.libc('_write', writing, x.heap.string('c'), 1);
  await x.f('_CFFileDescriptorDisableCallBacks', watched, Read);
  assert.deepEqual(await turn(), []);
  await x.f('_CFFileDescriptorInvalidate', watched);
  assert.deepEqual(x.callouts.splice(0).map(call => call.slice(0, 2)), [[Release, Info]]);
  assert.equal(await x.f('_CFFileDescriptorIsValid', watched), 0);
  assert.equal(await x.f('_CFFileDescriptorCreateRunLoopSource', 0, watched, 0), 0);
  assert.equal(x.table.exists(reading), false);
  const writer = await x.f('_CFFileDescriptorCreate', 0, writing, 0, Callout, 0);
  await x.f('_CFRunLoopAddSource', await x.f('_CFRunLoopGetCurrent'), await x.f('_CFFileDescriptorCreateRunLoopSource', 0, writer, 0), await x.str('kCFRunLoopDefaultMode'));
  await x.f('_CFFileDescriptorEnableCallBacks', writer, Read | Write);
  assert.deepEqual(await turn(), [[Callout, writer, Write, 0]]);
  await x.f('_CFRelease', writer);
  assert.equal(x.table.exists(writing), true);
});
