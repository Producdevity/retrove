import { expect, test } from "vite-plus/test";
import { SAVE_CHUNK_BYTES as CHUNK } from "../src/runtime/storage/records.ts";
import { Flag, saveStorage, savedFileHost } from "./saved-file-host.mjs";

const PATHS = ["/Documents/a", "/Documents/b", "/Library/Caches/c"];
const MAX_BYTES = 3 * CHUNK;
const STEPS = 1200;

/** toEqual on tens of kilobytes is slow, so equal bytes skip it. */
function agree(actual, expected) {
  if (actual instanceof Uint8Array && expected instanceof Uint8Array && Buffer.compare(actual, expected) === 0) return;
  expect(actual).toEqual(expected);
}
/** Small and repeatable. */
function randomness(seed) {
  let state = seed;
  const below = (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  };
  const near = () => Math.max(0, below(4) * CHUNK + below(3) * below(400) - 200);
  return { below, pick: (list) => list[below(list.length)], offset: () => Math.min(near(), MAX_BYTES),
    length: () => (below(6) ? 1 + below(300) : 1 + below(CHUNK + 500)) };
}
/** A file as plain bytes: what every read has to agree with. */
class Model {
  bytes = new Uint8Array(0);
  resize(size) {
    const next = new Uint8Array(size);
    next.set(this.bytes.subarray(0, size));
    this.bytes = next;
  }
  write(offset, bytes) {
    if (offset + bytes.length > this.bytes.length) this.resize(offset + bytes.length);
    this.bytes.set(bytes, offset);
  }
  read = (offset, count) => {
    const bytes = this.bytes.slice(offset, offset + count);
    return bytes.length ? bytes : 0;
  };
}

class Walk {
  files = new Map();
  open = [];
  constructor(seed, options) {
    this.random = randomness(seed);
    this.guest = savedFileHost(saveStorage(options));
    this.fill = seed;
  }
  bytes(length) {
    this.fill++;
    return Uint8Array.from({ length }, (_, i) => (i * 7 + this.fill) & 255);
  }
  async openOne() {
    const { random, guest, files } = this;
    if (this.open.length > 8) return this.closeOne();
    const path = random.pick(PATHS), truncate = !random.below(4), append = !random.below(4);
    const fd = await guest.open(path, Flag.Both | Flag.Create | (truncate ? Flag.Truncate : 0) | (append ? Flag.Append : 0));
    if (!files.has(path)) files.set(path, new Model());
    const file = files.get(path);
    if (truncate) file.resize(0);
    this.open.push({ fd, file, shared: { offset: 0 }, append });
  }
  async closeOne() {
    const [entry] = this.open.splice(this.random.below(this.open.length), 1);
    if (entry) expect(await this.guest.call("_close", entry.fd)).toBe(0);
  }
  async duplicate(entry) {
    if (this.open.length < 9) this.open.push({ ...entry, fd: await this.guest.call("_dup", entry.fd) });
  }
  async write(entry) {
    const bytes = this.bytes(this.random.length()), at = entry.append ? entry.file.bytes.length : entry.shared.offset;
    if (at + bytes.length > MAX_BYTES) return;
    const written = this.guest.write(entry.fd, bytes);
    entry.file.write(at, bytes);
    entry.shared.offset = at + bytes.length;
    expect(await written).toBe(bytes.length);
  }
  /** Reads through other descriptors while the write is still running. */
  async overlap(entry) {
    const { random, guest } = this, bytes = this.bytes(random.length()), offset = random.offset();
    const written = guest.pwrite(entry.fd, bytes, offset);
    entry.file.write(offset, bytes);
    const checks = [0, 1, 2].map(async (slot) => {
      const other = random.pick(this.open), at = random.below(2) ? offset : random.offset(), count = random.length();
      const expected = other.file.read(at, count);
      agree(await guest.pread(other.fd, count, at, guest.buffer + (slot + 2) * 2 * CHUNK), expected);
    });
    const other = random.pick(this.open), size = other.file.bytes.length;
    checks.push(guest.size(other.fd).then((now) => expect(now).toBe(size)));
    await Promise.all([...checks, written.then((n) => expect(n).toBe(bytes.length))]);
  }
  /** The guest's memory fails at the last byte, so whatever was put before is undone. */
  async failedWrite(entry) {
    const { guest, random } = this, bytes = this.bytes(CHUNK + random.below(500));
    guest.fault.at = guest.buffer + bytes.length - 1;
    expect(await guest.pwrite(entry.fd, bytes, random.offset())).toBe(-1);
    guest.fault.at = undefined;
  }
  async read(entry) {
    const count = this.random.length(), expected = entry.file.read(entry.shared.offset, count);
    agree(await this.guest.read(entry.fd, count), expected);
    entry.shared.offset += expected.length ?? 0;
  }
  async readAt(entry) {
    const count = this.random.length(), offset = this.random.offset();
    agree(await this.guest.pread(entry.fd, count, offset), entry.file.read(offset, count));
  }
  async seek(entry) {
    const { random, guest } = this, whence = random.below(3), base = [0, entry.shared.offset, entry.file.bytes.length][whence];
    const target = random.offset();
    expect(await guest.seek(entry.fd, target - base, whence)).toBe(BigInt(target));
    entry.shared.offset = target;
  }
  async truncate(entry) {
    const size = this.random.offset();
    expect(await this.guest.call("_ftruncate", entry.fd, size, 0)).toBe(0);
    entry.file.resize(size);
  }
  async rename() {
    const from = this.random.pick(PATHS), to = this.random.pick(PATHS);
    if (from === to || !this.files.has(from)) return;
    expect(await this.guest.call("_rename", from, to)).toBe(0);
    this.files.set(to, this.files.get(from));
    this.files.delete(from);
  }
  async unlink() {
    const path = this.random.pick(PATHS);
    if (this.files.delete(path)) expect(await this.guest.call("_unlink", path)).toBe(0);
  }
  async copy() {
    const from = this.random.pick(PATHS), to = this.random.pick(PATHS);
    if (from === to || !this.files.has(from)) return;
    expect(await this.guest.call("_copyfile", from, to, 0, 8)).toBe(0);
    if (!this.files.has(to)) this.files.set(to, new Model());
    this.files.get(to).bytes = this.files.get(from).bytes.slice();
  }
  async step() {
    const { random } = this, entry = this.open.length ? random.pick(this.open) : undefined;
    if (!entry) return this.openOne();
    const often = ["read", "readAt", "readAt", "write", "overlap", "seek"];
    const rare = ["openOne", "closeOne", "duplicate", "failedWrite", "truncate", "rename", "unlink", "copy"];
    const action = random.pick(random.below(3) ? often : rare);
    await this[action](entry);
  }
  async finish() {
    for (const { fd, file } of this.open) {
      expect(await this.guest.size(fd)).toBe(file.bytes.length);
      agree(await this.guest.pread(fd, MAX_BYTES * 2, 0), file.read(0, MAX_BYTES * 2));
    }
    await this.guest.close();
  }
}

for (const [name, options] of [
  ["with room for everything", {}],
  ["with room for two blocks", { cacheBytes: 2 * CHUNK }],
  ["without a cache", { locks: null }],
])
  test.each([1, 2, 3])(`mixed file calls agree with plain bytes, ${name}, seed %i`, { timeout: 60_000 }, async (seed) => {
    const walk = new Walk(seed, options);
    for (let i = 0; i < STEPS; i++) await walk.step();
    await walk.finish();
  });
