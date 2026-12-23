import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { fixture } from "./files-cases.mjs";
import { memoryStorage } from "./memory-storage.mjs";
import { networkImports } from "../src/runtime/ios/libc/network.ts";
import { portImports } from "../src/runtime/ios/libc/mach/port-imports.ts";
import { TASK_PORT, Right } from "../src/runtime/ios/libc/mach/constants.ts";
import { read32, readString, write32 } from "../src/runtime/memory/guest-memory.ts";

const [AF_INET, SOCK_STREAM] = [2, 1];
const ELSEWHERE = 0xf000;

/**
 * The arguments of an import are the registers of the CPU. While a call waits, other threads run and
 * the registers are theirs: `others` puts addresses of another thread in place.
 */
function registers(...words) {
  const live = [...words];
  const read = (index) => live[index] ?? 0;
  const others = () => live.fill(ELSEWHERE, 0, Math.max(live.push(ELSEWHERE), 8));
  return { read, others };
}
function memory() {
  const bytes = new Uint8Array(0x10000);
  const cpu = {
    read: (at, count) => bytes.slice(at, at + count),
    write: (at, data) => bytes.set(data, at),
    mappedBytes: bytes.length,
  };
  let next = 256;
  const alloc = (count) => (next += Math.ceil(count / 4) * 4) - Math.ceil(count / 4) * 4;
  const string = (text) => {
    const data = new TextEncoder().encode(`${text}\0`),
      at = alloc(data.length);
    cpu.write(at, data);
    return at;
  };
  const words = (...values) => {
    const at = alloc(values.length * 4);
    values.forEach((value, index) => write32(cpu, at + index * 4, value));
    return at;
  };
  /** What a call wrote through the registers of the other thread. */
  const strays = () => bytes.subarray(ELSEWHERE).filter((byte) => byte !== 0).length;
  return { cpu, heap: { alloc, zero: alloc, free() {}, string }, words, strays };
}

function connected() {
  const x = memory(),
    states = new Map();
  const table = {
    get: (fd) => states.get(fd),
    exists: (fd) => states.has(fd),
    install: (device) => {
      const fd = 3 + states.size;
      states.set(fd, { device });
      return fd;
    },
  };
  const errno = x.heap.zero(4);
  const funcs = networkImports(x.cpu, x.heap, () => errno, table);
  const call = (name, ...args) => funcs[name]((index) => args[index] ?? 0);
  const address = x.heap.zero(16);
  x.cpu.write(address, Uint8Array.of(16, AF_INET, 0x5a, 1, 127, 0, 0, 1));
  const [listening, client] = [1, 2].map(() => call("_socket", AF_INET, SOCK_STREAM, 0));
  call("_bind", listening, address, 16);
  call("_listen", listening, 4);
  assert.equal(call("_connect", client, address, 16), 0);
  return { ...x, funcs, call, client, server: call("_accept", listening, 0, 0) };
}

test("recvmsg that waited fills in the message it was called with", () => {
  const x = connected(),
    [first, rest, name] = [4, 8, 16].map(x.heap.zero);
  const header = x.words(name, 16, x.words(first, 2, rest, 8), 2, 0, 99, 99);
  const { read, others } = registers(x.server, header, 0),
    parked = x.funcs._recvmsg(read);
  assert.equal(parked.wait(), undefined);
  others();
  x.call("_send", x.client, x.heap.string("hello"), 6, 0);
  assert.equal(parked.wait(), 6);
  assert.deepEqual([...x.cpu.read(first, 2)], [104, 101]);
  assert.equal(readString(x.cpu, rest), "llo");
  assert.deepEqual([4, 20, 24].map((field) => read32(x.cpu, header + field)), [16, 0, 0]);
  assert.deepEqual([...x.cpu.read(name + 4, 4)], [127, 0, 0, 1]);
  assert.equal(x.strays(), 0);
});

test("recvfrom that waited reports the sender where its caller asked", () => {
  const x = connected(),
    [buffer, from] = [8, 16].map(x.heap.zero),
    size = x.words(16);
  const { read, others } = registers(x.server, buffer, 8, 0, from, size),
    parked = x.funcs._recvfrom(read);
  assert.equal(parked.wait(), undefined);
  others();
  x.call("_send", x.client, x.heap.string("hey"), 4, 0);
  assert.equal(parked.wait(), 4);
  assert.equal(readString(x.cpu, buffer), "hey");
  assert.deepEqual([...x.cpu.read(from + 4, 4)], [127, 0, 0, 1]);
  assert.equal(x.strays(), 0);
});

test("mach_msg that waited to send receives with its own arguments", () => {
  const x = memory(),
    { _mach_msg: message, _mach_port_allocate: allocate } = portImports(x.cpu).imports;
  const [SEND, RECEIVE, MAKE_SEND, BYTES] = [1, 2, 20, 28];
  const port = () => {
    const at = x.words(0);
    assert.equal(allocate((index) => [TASK_PORT, Right.Receive, at][index] ?? 0), 0);
    return read32(x.cpu, at);
  };
  const [busy, answers] = [port(), port()];
  const letter = (target, value) => x.words(MAKE_SEND, BYTES, target, 0, 0, 7, value);
  const send = (target, value) =>
    message(registers(letter(target, value), SEND, BYTES, 0, 0, 0).read);
  // Five messages fill a queue, so the next sender waits.
  for (let value = 1; value <= 5; value++) assert.equal(send(busy, value), 0);
  assert.equal(send(answers, 42), 0);
  const own = x.heap.zero(64);
  x.cpu.write(own, x.cpu.read(letter(busy, 6), BYTES));
  const { read, others } = registers(own, SEND | RECEIVE, BYTES, 64, answers, 0),
    parked = message(read);
  assert.equal(parked.wait(), undefined);
  others();
  const drained = x.heap.zero(64);
  assert.equal(message(registers(drained, RECEIVE, 0, 64, busy, 0).read), 0);
  assert.equal(read32(x.cpu, drained + 24), 1);
  assert.equal(parked.wait(), 0);
  assert.equal(read32(x.cpu, own + 24), 42);
  assert.equal(x.strays(), 0);
});

test("a funopen stream keeps the callbacks it was opened with", async () => {
  const calls = [];
  const guest = async (target) => {
    calls.push(target);
    return 0;
  };
  const env = fixture("waiting", memoryStorage(), undefined, undefined, undefined, guest);
  const { read, others } = registers(5, 1, 0, 3, 4),
    file = await env.files._funopen(read);
  others();
  assert.equal(await env.call("_fseek", file, 0, 0), 0);
  assert.equal(await env.call("_fclose", file), 0);
  assert.deepEqual(calls.filter((target) => target !== 1), [3, 4]);
});
