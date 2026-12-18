import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {readString, write32} from '../../src/runtime/memory/guest-memory.ts';

const STAT_MODE = 4;
const Whence = {Set:0, Current:1, End:2};
async function files(t) {
  const stored = new Map([['/Documents/save', Uint8Array.from({length:70000}, (_, i) => i & 255)]]), open = new Map();
  let next = 40;
  const x = await fixture(t, () => {}, new Map(), (cpu, heap) => {
    const errno = heap.zero(4);
    return {sys:{funcs:{
      ___error: () => errno,
      _open: a => {
        const path = readString(cpu, a(0));
        if (!stored.has(path)) { write32(cpu, errno, 2); return -1; }
        open.set(++next, {path, at:0});
        return next;
      },
      _read: a => {
        const file = open.get(a(0)), bytes = stored.get(file.path).subarray(file.at, file.at + a(2));
        cpu.write(a(1), bytes);
        file.at += bytes.length;
        return bytes.length;
      },
      _write: a => {
        const file = open.get(a(0)), count = Math.min(3, a(2)), before = stored.get(file.path);
        const after = new Uint8Array(Math.max(before.length, file.at + count));
        after.set(before);
        after.set(cpu.read(a(1), count), file.at);
        stored.set(file.path, after);
        file.at += count;
        return count;
      },
      _lseek: a => {
        const file = open.get(a(0)), base = {[Whence.Set]:0, [Whence.Current]:file.at, [Whence.End]:stored.get(file.path).length}[a(3)];
        file.at = base + a(1) + a(2) * 2 ** 32;
        return BigInt(file.at);
      },
      _stat: a => {
        if (!stored.has(readString(cpu, a(0)))) { write32(cpu, errno, 2); return -1; }
        cpu.write(a(1) + STAT_MODE, Uint8Array.of(0xa4, 0x81));
        return 0;
      },
      _close: a => open.delete(a(0)) ? 0 : -1,
    }}};
  });
  const string = value => x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string(value));
  const bytes = async data => [...x.cpu.read(await x.send(data, 'bytes'), await x.send(data, 'length'))];
  return {...x, stored, open, string, bytes};
}

test('NSFileHandle reads whole files and ranges and closes its descriptor once', async t => {
  const x = await files(t), handle = await x.send(x.cls('NSFileHandle'), 'fileHandleForReadingAtPath:', await x.string('/Documents/save'));
  assert.deepEqual(await x.bytes(await x.send(handle, 'readDataToEndOfFile')), [...x.stored.get('/Documents/save')]);
  assert.equal(await x.send(await x.send(handle, 'readDataToEndOfFile'), 'length'), 0);
  await x.send(handle, 'seekToFileOffset:', 258, 0);
  assert.deepEqual(await x.bytes(await x.send(handle, 'readDataOfLength:', 3)), [2,3,4]);
  assert.equal(await x.send(handle, 'offsetInFile'), 261n);
  assert.equal(await x.send(handle, 'seekToEndOfFile'), 70000n);
  await x.send(handle, 'closeFile');
  await x.send(handle, 'closeFile');
  assert.equal(x.open.size, 0);
  await assert.rejects(async () => x.send(handle, 'readDataToEndOfFile'), /after closeFile/);
});
test('NSFileHandle writes every byte at the file position, and is nil for a missing file', async t => {
  const x = await files(t), path = await x.string('/Documents/save');
  x.stored.set('/Documents/save', Uint8Array.of(1,2,3,4,5,6,7,8));
  const handle = await x.send(x.cls('NSFileHandle'), 'fileHandleForWritingAtPath:', path);
  const source = x.heap.alloc(5);
  x.cpu.write(source, Uint8Array.of(20,21,22,23,24));
  await x.send(handle, 'seekToFileOffset:', 2, 0);
  await x.send(handle, 'writeData:', await x.send(x.cls('NSData'), 'dataWithBytes:length:', source, 5));
  assert.deepEqual([...x.stored.get('/Documents/save')], [1,2,20,21,22,23,24,8]);
  assert.equal(await x.send(x.cls('NSFileHandle'), 'fileHandleForReadingAtPath:', await x.string('/Documents/none')), 0);
});
test('NSFileHandle shares standard and null handles, adopts descriptors and opens file URLs', async t => {
  const x = await files(t), cls = x.cls('NSFileHandle');
  const output = await x.send(cls, 'fileHandleWithStandardOutput');
  assert.equal(await x.send(cls, 'fileHandleWithStandardOutput'), output);
  assert.equal(await x.send(output, 'fileDescriptor'), 1);
  const empty = await x.send(cls, 'fileHandleWithNullDevice');
  assert.equal(await x.send(await x.send(empty, 'readDataToEndOfFile'), 'length'), 0);
  await x.send(empty, 'writeData:', await x.send(x.cls('NSData'), 'data'));
  const url = path => x.send(x.cls('NSURL'), 'fileURLWithPath:', path);
  const error = x.heap.zero(4);
  const handle = await x.send(cls, 'fileHandleForReadingFromURL:error:', await url(await x.string('/Documents/save')), error);
  assert.equal(await x.send(await x.send(handle, 'readDataOfLength:', 4), 'length'), 4);
  assert.equal(await x.send(cls, 'fileHandleForReadingFromURL:error:', await url(await x.string('/Documents/none')), error), 0);
  assert.equal(await x.send(x.read(error), 'code'), 260);
  const descriptor = [...x.open.keys()][0];
  const adopted = await x.send(await x.send(cls, 'alloc'), 'initWithFileDescriptor:closeOnDealloc:', descriptor, 0);
  await x.send(adopted, 'closeFile');
  assert.ok(x.open.has(descriptor));
  await x.send(handle, 'closeFile');
  assert.equal(x.open.size, 0);
});
test('NSFileManager reports volume space that fits a signed 32-bit number, and no iCloud container', async t => {
  const x = await files(t), manager = await x.send(x.cls('NSFileManager'), 'defaultManager'), error = x.heap.zero(4);
  const space = await x.send(manager, 'attributesOfFileSystemForPath:error:', await x.string('/Documents/save'), error);
  const free = await x.send(await x.send(space, 'objectForKey:', await x.string('NSFileSystemFreeSize')), 'longLongValue');
  assert.ok(free > 0n && free < 2n ** 31n);
  assert.equal(await x.send(await x.send(space, 'objectForKey:', await x.string('NSFileSystemSize')), 'longLongValue'), 16_000_000_000n);
  assert.equal(await x.send(manager, 'attributesOfFileSystemForPath:error:', await x.string('/missing'), error), 0);
  assert.notEqual(x.read(error), 0);
  assert.equal(await x.send(manager, 'URLForUbiquityContainerIdentifier:', 0), 0);
});
