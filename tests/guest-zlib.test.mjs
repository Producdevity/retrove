import assert from 'node:assert/strict';
import {test} from 'vite-plus/test';
import {deflateSync, inflateSync} from 'node:zlib';
import {createCPU} from '../src/runtime/cpu/cpu.ts';
import {guestZlibStreams} from '../src/runtime/ios/libc/guest-zlib.ts';
import {Heap, read32, write32} from '../src/runtime/memory/guest-memory.ts';

async function fixture(t) {
  const cpu = await createCPU(), heap = new Heap(cpu), gates = new Map();
  t.onTestFinished(() => cpu.close());
  const gateway = 0x28000000, done = gateway + 4092, stack = 0x40000000 - 4096;
  cpu.map(gateway, 4096, 5); cpu.map(stack, 4096, 3);
  for (let p = gateway; p < gateway + 64; p += 4) write32(cpu, p, 0xe7f000f0);
  let pending;
  cpu.trapRange(gateway, gateway + 60, (_, at) => { pending = at; });
  function hostGate(_, fn) {
    const address = gateway + gates.size * 4;
    gates.set(address, fn);
    return address;
  }
  const funcs = guestZlibStreams(cpu, heap, hostGate);
  async function call(name, ...args) {
    const jump = await funcs[name](i => args[i]);
    if (typeof jump === 'number') return jump;
    const sp = stack + 2048;
    cpu.setReg(13, sp); cpu.setReg(14, done);
    args.forEach((arg, i) => i < 4 ? cpu.setReg(i, arg) : write32(cpu, sp+4*(i-4), arg));
    let pc = jump.jump;
    for (let slice = 0; slice < 20000; slice++) {
      const result = cpu.run(pc, {until: done, count: 8192});
      if (result.reason === 'until') return cpu.getReg(0) | 0;
      if (result.reason === 'trap') {
        const value = gates.get(pending)(i => cpu.getReg(i));
        if (value !== undefined) cpu.setReg(0, value);
        pc = cpu.getReg(14);
      } else pc = result.pc;
    }
    throw Error('Guest zlib exceeded the fixture instruction budget');
  }
  return {cpu, heap, call, hostGate};
}

test('upstream ARM zlib consumes a stream in pieces and invokes guest allocator callbacks', async t => {
  const {cpu, heap, call, hostGate} = await fixture(t);
  const plain = Buffer.from('Welcome to Rapture. '.repeat(120)), compressed = deflateSync(plain);
  const stream = heap.zero(56), input = heap.alloc(compressed.length), output = heap.alloc(plain.length);
  const version = heap.string('1.2.8'), held = new Set();
  const context = 0x1050;
  write32(cpu, stream + 40, context);
  const allocGate = hostGate({}, args => {
    assert.equal(args(0), context);
    const p = heap.zero(args(1)*args(2));
    held.add(p);
    return p;
  });
  const freeGate = hostGate({}, args => {
    assert.equal(args(0), context);
    const p = args(1);
    assert.ok(held.delete(p));
    heap.free(p);
  });
  // These callback pointers name guest ARM veneers; neither is a host gate.
  const code = 0x31000000;
  cpu.map(code, 4096, 5);
  for (const [offset, target] of [[0, allocGate], [8, freeGate]]) {
    write32(cpu, code+offset, 0xe51ff004);
    write32(cpu, code+offset+4, target);
  }
  write32(cpu, stream + 32, code); write32(cpu, stream + 36, code + 8);
  cpu.write(input, compressed);
  assert.equal(await call('_inflateInit2_', stream, 15, version, 55), -6);
  assert.equal(await call('_inflateInit2_', stream, 15, version, 56), 0);
  assert.ok(held.has(read32(cpu, stream+28)));
  write32(cpu, stream, input); write32(cpu, stream+4, compressed.length);
  write32(cpu, stream+12, output);
  let result = 0;
  while (result === 0) {
    write32(cpu, stream+16, Math.min(147, plain.length-read32(cpu,stream+20)));
    result = await call('_inflate', stream, 0);
  }
  assert.equal(result, 1);
  assert.equal(read32(cpu, stream + 8), compressed.length);
  assert.equal(read32(cpu, stream + 20), plain.length);
  assert.deepEqual(Buffer.from(cpu.read(output, plain.length)), plain);
  assert.equal(await call('_inflateEnd', stream), 0);
  assert.equal(held.size, 0);
});

test('upstream ARM deflate uses callable default alloc/free and produces a standard zlib stream', async t => {
  const {cpu, heap, call} = await fixture(t);
  const plain = Buffer.from('Darwin streaming deflate '.repeat(50));
  const stream = heap.zero(56), input = heap.alloc(plain.length), output = heap.alloc(512);
  cpu.write(input, plain);
  assert.equal(await call('_deflateInit2_', stream, 6, 8, 15, 8, 0, heap.string('1.2.8'), 56), 0);
  assert.ok(read32(cpu, stream + 32));
  assert.ok(read32(cpu, stream + 36));
  write32(cpu, stream, input); write32(cpu, stream+4, plain.length);
  write32(cpu, stream+12, output); write32(cpu, stream+16, 512);
  assert.equal(await call('_deflate', stream, 4), 1);
  assert.deepEqual(inflateSync(cpu.read(output, read32(cpu, stream+20))), plain);
  assert.equal(await call('_deflateEnd', stream), 0);
});

async function deflateWith(env, plain, setup) {
  const {cpu, heap, call} = env;
  const stream = heap.zero(56), input = heap.alloc(plain.length + 1), output = heap.alloc(4096);
  cpu.write(input, plain);
  assert.equal(await call('_deflateInit_', stream, 6, heap.string('1.2.5'), 56), 0);
  await setup?.(stream);
  write32(cpu, stream, input); write32(cpu, stream + 4, plain.length);
  write32(cpu, stream + 12, output); write32(cpu, stream + 16, 4096);
  assert.equal(await call('_deflate', stream, 4), 1);
  const compressed = Buffer.from(cpu.read(output, read32(cpu, stream + 20)));
  return {stream, compressed};
}

test('deflateInit_ and inflateInit_ check the version and structure size', async t => {
  const env = await fixture(t), {heap, call} = env;
  const stream = heap.zero(56), version = heap.string('1.2.5');
  assert.equal(await call('_deflateInit_', stream, 6, version, 55), -6);
  assert.equal(await call('_deflateInit_', stream, 6, heap.string('2.0'), 56), -6);
  assert.equal(await call('_inflateInit_', stream, version, 54), -6);
  assert.equal(await call('_inflateInit_', 0, version, 56), -2);
  assert.equal(await call('_inflateInit_', stream, version, 56), 0);
  assert.equal(await call('_inflateEnd', stream), 0);
});

test('dictionaries, resets and bounds work through the ARM zlib', async t => {
  const env = await fixture(t), {cpu, heap, call} = env;
  const plain = Buffer.from('dictionary words repeat: alpha beta gamma delta alpha beta gamma');
  const dictionary = Buffer.from('alpha beta gamma delta'), dictionaryAt = heap.alloc(64);
  cpu.write(dictionaryAt, dictionary);
  const {stream: encoder, compressed} = await deflateWith(env, plain, async stream => {
    assert.equal(await call('_deflateSetDictionary', stream, dictionaryAt, dictionary.length), 0);
  });
  assert.ok(await call('_deflateBound', encoder, plain.length) >= compressed.length);
  assert.equal(await call('_deflateReset', encoder), 0);
  assert.equal(await call('_deflateParams', encoder, 9, 1), 0);
  assert.equal(await call('_deflateTune', encoder, 8, 16, 128, 256), 0);
  assert.equal(await call('_deflateEnd', encoder), 0);
  const decoder = heap.zero(56), input = heap.alloc(compressed.length), output = heap.alloc(256);
  cpu.write(input, compressed);
  assert.equal(await call('_inflateInit_', decoder, heap.string('1.2.5'), 56), 0);
  write32(cpu, decoder, input); write32(cpu, decoder + 4, compressed.length);
  write32(cpu, decoder + 12, output); write32(cpu, decoder + 16, 256);
  assert.equal(await call('_inflate', decoder, 0), 2);
  assert.equal(await call('_inflateSetDictionary', decoder, dictionaryAt, dictionary.length), 0);
  assert.equal(await call('_inflate', decoder, 4), 1);
  assert.deepEqual(Buffer.from(cpu.read(output, read32(cpu, decoder + 20))), plain);
  assert.equal(await call('_inflateReset', decoder), 0);
  assert.equal(read32(cpu, decoder + 20), 0);
  assert.equal(await call('_inflateReset2', decoder, -15), 0);
  assert.equal(await call('_inflateEnd', decoder), 0);
});

test('copying a stream, gzip headers, prime and mark behave like zlib', async t => {
  const env = await fixture(t), {cpu, heap, call} = env;
  const plain = Buffer.from('header test '.repeat(20)), name = heap.string('note.txt');
  const header = heap.zero(52);
  write32(cpu, header + 4, 0x12345678);
  write32(cpu, header + 28, name);
  const {stream, compressed} = await (async () => {
    const input = heap.alloc(plain.length), output = heap.alloc(1024), stream = heap.zero(56);
    cpu.write(input, plain);
    assert.equal(await call('_deflateInit2_', stream, 6, 8, 31, 8, 0, heap.string('1.2.5'), 56), 0);
    assert.equal(await call('_deflateSetHeader', stream, header), 0);
    const copy = heap.zero(56);
    assert.equal(await call('_deflateCopy', copy, stream), 0);
    write32(cpu, copy, input); write32(cpu, copy + 4, plain.length);
    write32(cpu, copy + 12, output); write32(cpu, copy + 16, 1024);
    assert.equal(await call('_deflate', copy, 4), 1);
    assert.equal(await call('_deflateEnd', copy), 0);
    assert.equal(await call('_deflateEnd', stream), 0);
    return {stream: copy, compressed: Buffer.from(cpu.read(output, read32(cpu, copy + 20)))};
  })();
  void stream;
  const {gunzipSync} = await import('node:zlib');
  assert.deepEqual(gunzipSync(compressed), plain);
  assert.equal(compressed.subarray(10, 19).toString(), 'note.txt\0');
  const decoder = heap.zero(56), result = heap.zero(52), names = heap.alloc(64);
  write32(cpu, result + 28, names); write32(cpu, result + 32, 64);
  const input = heap.alloc(compressed.length), output = heap.alloc(512);
  cpu.write(input, compressed);
  assert.equal(await call('_inflateInit2_', decoder, 31, heap.string('1.2.5'), 56), 0);
  assert.equal(await call('_inflateGetHeader', decoder, result), 0);
  write32(cpu, decoder, input); write32(cpu, decoder + 4, compressed.length);
  write32(cpu, decoder + 12, output); write32(cpu, decoder + 16, 512);
  const copy = heap.zero(56);
  assert.equal(await call('_inflateCopy', copy, decoder), 0);
  assert.equal(await call('_inflate', decoder, 4), 1);
  assert.equal(read32(cpu, result + 4), 0x12345678);
  assert.equal(read32(cpu, result + 48), 1);
  assert.equal(Buffer.from(cpu.read(names, 9)).toString(), 'note.txt\0');
  assert.equal(await call('_inflateSyncPoint', decoder), 0);
  assert.equal(await call('_inflateEnd', decoder), 0);
  assert.equal(await call('_inflateEnd', copy), 0);
  assert.equal(await call('_inflatePrime', 0, 1, 1), -2);
});

test('checksum helpers match the reference values', async t => {
  const env = await fixture(t), {cpu, heap, call} = env;
  const left = Buffer.from('hello '), right = Buffer.from('world'), at = heap.alloc(64);
  cpu.write(at, left);
  const first = await call('_adler32', 1, at, left.length) >>> 0;
  cpu.write(at, right);
  const second = await call('_adler32', 1, at, right.length) >>> 0;
  cpu.write(at, Buffer.concat([left, right]));
  const whole = await call('_adler32', 1, at, left.length + right.length) >>> 0;
  assert.equal(await call('_adler32', 1, 0, 0) >>> 0, 1);
  assert.equal(await call('_adler32_combine', first, second, right.length) >>> 0, whole);
  assert.equal(whole, 0x1a0b045d);
  const {crc32} = await import('node:zlib');
  const crcLeft = crc32(left), crcRight = crc32(right);
  assert.equal(await call('_crc32_combine', crcLeft, crcRight, right.length) >>> 0, crc32(Buffer.concat([left, right])));
});

test('back-end inflate initialises and releases with a caller window', async t => {
  const env = await fixture(t), {heap, call} = env;
  const stream = heap.zero(56), window = heap.alloc(32768);
  assert.equal(await call('_inflateBackInit_', stream, 15, window, heap.string('1.2.5'), 56), 0);
  assert.equal(await call('_inflateBackEnd', stream), 0);
  assert.equal(await call('_inflateBackInit_', stream, 15, window, heap.string('1.2.5'), 20), -6);
});
