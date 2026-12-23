import assert from 'node:assert/strict';
import {test} from 'vite-plus/test';
import {gunzipSync, gzipSync} from 'node:zlib';
import {fileImports} from '../src/runtime/ios/libc/files/index.ts';
import {gzipImports} from '../src/runtime/ios/libc/gzip/index.ts';
import {zlibInfoImports, compressBound} from '../src/runtime/ios/libc/zlib-info.ts';
import {memoryStorage} from './memory-storage.mjs';

const ERRNO = 8;
function setup() {
  const memory = new Uint8Array(8 << 20), view = new DataView(memory.buffer);
  const cpu = {read: (p, n) => memory.slice(p, p + n), write: (p, b) => memory.set(b, p)};
  let end = 4096;
  const spare = new Map();
  const sizes = new Map();
  const heap = {
    alloc(n) {
      const size = Math.max(16, (n + 15) & ~15), reuse = spare.get(size)?.pop();
      if (reuse) return reuse;
      const p = end; end += size; sizes.set(p, size); return p;
    },
    zero(n) { const p = this.alloc(n); memory.fill(0, p, p + n); return p; },
    free(p) { const size = sizes.get(p); if (size) (spare.get(size) ?? spare.set(size, []).get(size)).push(p); },
    string(s) { const b = new TextEncoder().encode(s + '\0'), p = this.alloc(b.length); cpu.write(p, b); return p; },
  };
  const files = fileImports(cpu, {bundlePath: 'Payload/T.app', info: {CFBundleIdentifier: 'gzip'}, has: () => false, entries: new Map()},
    heap, () => ERRNO, () => {}, memoryStorage());
  const gz = gzipImports(cpu, heap, () => ERRNO, files);
  const info = zlibInfoImports(heap);
  const call = (name, ...args) => (gz[name] ?? files[name] ?? info[name])(i => args[i] ?? 0);
  const text = p => { const out = []; for (let a = p; memory[a]; a++) out.push(memory[a]); return Buffer.from(out).toString('latin1'); };
  async function put(path, bytes) {
    const fd = await call('_open', heap.string(path), 0x602);
    const buffer = heap.alloc(bytes.length + 1); cpu.write(buffer, bytes);
    assert.equal(await call('_write', fd, buffer, bytes.length), bytes.length);
    await call('_close', fd);
  }
  async function get(path) {
    const fd = await call('_open', heap.string(path), 0);
    const buffer = heap.alloc(1 << 20), n = await call('_read', fd, buffer, 1 << 20);
    await call('_close', fd);
    return Buffer.from(cpu.read(buffer, n));
  }
  const open = (path, mode) => call('_gzopen', heap.string(path), heap.string(mode));
  async function read(file, count) {
    const buffer = heap.alloc(count + 1), n = await call('_gzread', file, buffer, count);
    return n < 0 ? n : Buffer.from(cpu.read(buffer, n));
  }
  const write = async (file, data) => { const b = Buffer.from(data), p = heap.alloc(b.length + 1); cpu.write(p, b); return call('_gzwrite', file, p, b.length); };
  const errnum = async file => { const p = heap.zero(4); const message = text(await call('_gzerror', file, p)); return [view.getInt32(p, true), message]; };
  return {call, put, get, open, read, write, errnum, text, heap, cpu, view};
}

test('gzwrite output is a standard gzip file and gzprintf, gzputs and gzputc append to it', async () => {
  const x = setup();
  const file = await x.open('/Documents/out.gz', 'wb9');
  assert.ok(file);
  assert.equal(await x.write(file, 'hello '), 6);
  assert.equal(await x.call('_gzputs', file, x.heap.string('world\n')), 6);
  assert.equal(await x.call('_gzputc', file, 0x141), 0x41);
  assert.equal(await x.call('_gzprintf', file, x.heap.string('|%d|%s|'), 42, x.heap.string('ok')), 7);
  assert.equal(await x.call('_gztell', file), 20);
  assert.equal(await x.call('_gzflush', file, 2), 0);
  assert.equal(await x.call('_gzclose', file), 0);
  assert.equal(gunzipSync(await x.get('/Documents/out.gz')).toString(), 'hello world\nA|42|ok|');
});

test('an empty gz file is still a valid gzip stream and a missing file reports errno', async () => {
  const x = setup();
  assert.equal(await x.call('_gzclose', await x.open('/Documents/empty.gz', 'w')), 0);
  assert.equal(gunzipSync(await x.get('/Documents/empty.gz')).length, 0);
  assert.equal(await x.open('/Documents/missing.gz', 'r'), 0);
  assert.equal(x.view.getUint32(ERRNO, true), 2);
  assert.equal(await x.open('/Documents/x.gz', 'r+'), 0);
  assert.equal(await x.open('/Documents/x.gz', 'z'), 0);
});

test('gzread decodes gzip, concatenated members and plain files transparently', async () => {
  const x = setup();
  const plain = Buffer.from('line one\nline two\nlast'.repeat(3000));
  await x.put('/Documents/a.gz', Buffer.concat([gzipSync(plain), gzipSync(Buffer.from('tail'))]));
  const gz = await x.open('/Documents/a.gz', 'rb');
  assert.equal(await x.call('_gzdirect', gz), 0);
  const all = Buffer.concat([await x.read(gz, 40000), await x.read(gz, 40000), await x.read(gz, 100000)]);
  assert.equal(all.toString(), plain.toString() + 'tail');
  assert.equal(await x.call('_gzeof', gz), 1);
  assert.equal((await x.read(gz, 10)).length, 0);
  assert.equal(await x.call('_gzclose_r', gz), 0);
  await x.put('/Documents/raw.txt', plain.subarray(0, 100));
  const raw = await x.open('/Documents/raw.txt', 'r');
  assert.equal(await x.call('_gzdirect', raw), 1);
  assert.equal((await x.read(raw, 100)).toString(), plain.subarray(0, 100).toString());
  assert.equal(await x.call('_gzeof', raw), 0);
  assert.equal((await x.read(raw, 1)).length, 0);
  assert.equal(await x.call('_gzeof', raw), 1);
});

test('gzgets, gzgetc, gzungetc, gzseek, gztell and gzrewind follow zlib semantics', async () => {
  const x = setup();
  await x.put('/Documents/t.gz', gzipSync('alpha\nbeta\ngamma'));
  const file = await x.open('/Documents/t.gz', 'r');
  const line = x.heap.alloc(64);
  assert.equal(await x.call('_gzgets', file, line, 64), line);
  assert.equal(x.text(line), 'alpha\n');
  assert.equal(await x.call('_gzgets', file, line, 4), line);
  assert.equal(x.text(line), 'bet');
  assert.equal(await x.call('_gzgetc', file), 'a'.charCodeAt(0));
  assert.equal(await x.call('_gzungetc', 'Z'.charCodeAt(0), file), 90);
  assert.equal(await x.call('_gzungetc', -1, file), -1);
  assert.equal(await x.call('_gzgetc', file), 90);
  assert.equal(await x.call('_gztell', file), 10);
  assert.equal(await x.call('_gzseek', file, 2, 1), 12);
  assert.equal(await x.call('_gztell', file), 12);
  assert.equal((await x.read(file, 2)).toString(), 'am');
  assert.equal(await x.call('_gzseek', file, 0, 2), -1);
  assert.equal(await x.call('_gzseek', file, 1, 0), 1);
  assert.equal((await x.read(file, 4)).toString(), 'lpha');
  assert.equal(await x.call('_gzrewind', file), 0);
  assert.equal(await x.call('_gztell', file), 0);
  assert.equal((await x.read(file, 5)).toString(), 'alpha');
  assert.equal(await x.call('_gzgets', file, line, 0), 0);
  assert.ok((await x.call('_gzoffset', file)) > 0);
  await x.call('_gzclose', file);
});

test('truncated and corrupt streams report zlib error codes and messages', async () => {
  const x = setup();
  const good = gzipSync(Buffer.from('some compressible text '.repeat(500)));
  await x.put('/Documents/cut.gz', good.subarray(0, good.length - 10));
  const cut = await x.open('/Documents/cut.gz', 'r');
  const got = await x.read(cut, 100000);
  assert.ok(got.length > 0);
  assert.deepEqual(await x.errnum(cut), [-5, '/Documents/cut.gz: unexpected end of file']);
  assert.equal(await x.call('_gzclose_r', cut), -5);
  const damaged = Buffer.from(good); damaged[damaged.length - 6] ^= 0xff;
  await x.put('/Documents/bad.gz', damaged);
  const bad = await x.open('/Documents/bad.gz', 'r');
  assert.equal(await x.read(bad, 100000), -1);
  assert.deepEqual(await x.errnum(bad), [-3, '/Documents/bad.gz: incorrect data check']);
  assert.equal(await x.read(bad, 1), -1);
  await x.call('_gzclearerr', bad);
  assert.deepEqual(await x.errnum(bad), [0, '']);
  assert.equal(await x.call('_gzclose_w', bad), -2);
  await x.call('_gzclose', bad);
});

test('write-only operations reject read files and the reverse, and large lengths fail', async () => {
  const x = setup();
  await x.put('/Documents/r.gz', gzipSync('data'));
  const reader = await x.open('/Documents/r.gz', 'r');
  assert.equal(await x.write(reader, 'x'), 0);
  assert.equal(await x.call('_gzflush', reader, 2), -2);
  assert.equal(await x.call('_gzsetparams', reader, 1, 0), -2);
  assert.equal(await x.call('_gzclose_w', reader), -2);
  const buffer = x.heap.alloc(16);
  assert.equal(await x.call('_gzread', reader, buffer, 0x80000000), -1);
  assert.equal((await x.errnum(reader))[0], -2);
  await x.call('_gzclearerr', reader);
  assert.equal(await x.call('_gzbuffer', reader, 64), 0);
  await x.call('_gzread', reader, buffer, 1);
  assert.equal(await x.call('_gzbuffer', reader, 64), -1);
  assert.equal(await x.call('_gzclose_r', reader), 0);
  const writer = await x.open('/Documents/w.gz', 'wb1f');
  assert.equal(await x.call('_gzread', writer, buffer, 1), -1);
  assert.equal(await x.call('_gzdirect', writer), 0);
  assert.equal(await x.call('_gzseek', writer, -1, 1), -1);
  assert.equal(await x.call('_gzseek', writer, 5, 0), 5);
  assert.equal(await x.write(writer, 'ab'), 2);
  assert.equal(await x.call('_gzsetparams', writer, 9, 0), 0);
  assert.equal(await x.call('_gzsetparams', writer, 10, 0), -2);
  assert.equal(await x.write(writer, 'cd'), 2);
  assert.equal(await x.call('_gzclose_w', writer), 0);
  assert.equal(gunzipSync(await x.get('/Documents/w.gz')).toString('latin1'), '\0\0\0\0\0abcd');
  assert.equal(await x.call('_gzclose', 0), -2);
});

test('gzdopen wraps an open descriptor, append adds a member and the zlib info calls match iOS 7', async () => {
  const x = setup();
  await x.put('/Documents/d.gz', gzipSync('first '));
  const append = await x.open('/Documents/d.gz', 'ab');
  assert.equal(await x.write(append, 'second'), 6);
  assert.equal(await x.call('_gzclose', append), 0);
  assert.equal(gunzipSync(await x.get('/Documents/d.gz')).toString(), 'first second');
  const fd = await x.call('_open', x.heap.string('/Documents/d.gz'), 0);
  const file = await x.call('_gzdopen', fd, x.heap.string('rb'));
  assert.equal((await x.read(file, 100)).toString(), 'first second');
  assert.equal((await x.errnum(file))[1], '');
  assert.equal(await x.call('_gzclose', file), 0);
  assert.equal(await x.call('_close', fd), -1);
  assert.equal(await x.call('_gzdopen', -1, x.heap.string('r')), 0);
  assert.equal(x.text(await x.call('_zlibVersion')), '1.2.5');
  assert.equal(await x.call('_zlibCompileFlags'), 0x55);
  assert.equal(x.text(await x.call('_zError', -3)), 'data error');
  assert.equal(x.text(await x.call('_zError', 2)), 'need dictionary');
  assert.equal(x.text(await x.call('_zError', 99)), '');
  assert.equal(compressBound(0), 13);
  assert.equal(compressBound(1 << 20), (1 << 20) + 256 + 64 + 13);
});
