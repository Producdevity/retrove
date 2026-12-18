import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { memoryStorage } from "./memory-storage.mjs";
import { fixture } from "./files-cases.mjs";

async function open(env, path, mode, content) {
  const { call, heap, cpu } = env;
  const file = await call("_fopen", heap.string(path), heap.string(mode));
  assert.notEqual(file, 0);
  if (content !== undefined) {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const buffer = heap.zero(bytes.length || 1);
    cpu.write(buffer, bytes);
    assert.equal(await call("_fwrite", buffer, 1, bytes.length, file), bytes.length);
    await call("_rewind", file);
  }
  return file;
}
const text = (env, pointer, length) => new TextDecoder().decode(env.cpu.read(pointer, length));
const word = (env, pointer) => new DataView(env.cpu.read(pointer, 4).buffer).getUint32(0, true);

test("character reads and writes share the stream position and flags", async () => {
  const env = fixture("chars", memoryStorage());
  const { call } = env;
  const file = await open(env, "/tmp/chars", "w+", "ab");
  assert.equal(await call("_fgetc", file), 97);
  assert.equal(await call("_getc_unlocked", file), 98);
  assert.equal(await call("_fgetc", file), -1);
  assert.equal(await call("_feof", file), 1);
  assert.equal(await call("_putc", 0x1ff, file), 255);
  assert.equal(await call("_putc_unlocked", 100, file), 100);
  assert.equal(await call("_ftell", file), 4);
  await call("_fseek", file, 2, 0);
  assert.equal(await call("_fgetc", file), 255);
  assert.equal(await call("_ungetc", 7, file), 7);
  assert.equal(await call("_ftell", file), 2);
  assert.equal(await call("_fgetc", file), 7);
  assert.equal(await call("_fgetc", file), 100);
});

test("getline and getdelim grow the buffer and report length without the terminator", async () => {
  const env = fixture("lines", memoryStorage());
  const { call, heap } = env;
  const long = "x".repeat(300);
  const file = await open(env, "/tmp/lines", "w+", `one\n${long}\ntail`);
  const line = heap.zero(4),
    capacity = heap.zero(4);
  assert.equal(await call("_getline", line, capacity, file), 4);
  assert.equal(text(env, word(env, line), 4), "one\n");
  assert.equal(word(env, capacity) >= 5, true);
  assert.equal(await call("_getline", line, capacity, file), 301);
  assert.equal(text(env, word(env, line), 301), `${long}\n`);
  assert.equal(env.cpu.read(word(env, line) + 301, 1)[0], 0);
  assert.equal(await call("_getdelim", line, capacity, 0x69, file), 3);
  assert.equal(text(env, word(env, line), 3), "tai");
  assert.equal(await call("_getline", line, capacity, file), 1);
  assert.equal(await call("_getline", line, capacity, file), -1);
  assert.equal(await call("_feof", file), 1);
  assert.equal(await call("_getline", 0, capacity, file), -1);
  assert.equal(env.errno(), 22);
});

test("fgetln returns the stream line buffer and its length", async () => {
  const env = fixture("fgetln", memoryStorage());
  const { call, heap } = env;
  const file = await open(env, "/tmp/ln", "w+", "ab\ncd");
  const length = heap.zero(4);
  const first = await call("_fgetln", file, length);
  assert.equal(text(env, first, word(env, length)), "ab\n");
  const second = await call("_fgetln", file, length);
  assert.equal(text(env, second, word(env, length)), "cd");
  assert.equal(await call("_fgetln", file, length), 0);
});

test("fseeko, ftello, fgetpos and fsetpos use 64-bit offsets", async () => {
  const env = fixture("position", memoryStorage());
  const { call, heap } = env;
  const file = await open(env, "/tmp/pos", "w+", "0123456789");
  assert.equal(await call("_fseeko", file, 4, 0, 0), 0);
  assert.equal(await call("_ftello", file), 4n);
  assert.equal(await call("_fseeko", file, 0xfffffffe, 0xffffffff, 1), 0);
  assert.equal(await call("_ftello", file), 2n);
  assert.equal(await call("_fseeko", file, 0xffffffff, 0xffffffff, 0), -1);
  assert.equal(env.errno(), 22);
  const position = heap.zero(8);
  assert.equal(await call("_fgetpos", file, position), 0);
  await call("_fseek", file, 0, 2);
  assert.equal(await call("_ftello", file), 10n);
  assert.equal(await call("_fsetpos", file, position), 0);
  assert.equal(await call("_fgetc", file), 50);
  assert.equal(await call("_ungetc", 50, file), 50);
  assert.equal(await call("_ftello", file), 2n);
});

test("getw and putw move native ints", async () => {
  const env = fixture("words", memoryStorage());
  const { call } = env;
  const file = await open(env, "/tmp/words", "w+");
  assert.equal(await call("_putw", 0x01020304, file), 0);
  assert.equal(await call("_putw", -1, file), 0);
  await call("_rewind", file);
  assert.equal(await call("_getw", file), 0x01020304);
  assert.equal(await call("_getw", file), -1);
  assert.equal(await call("_feof", file), 0);
  assert.equal(await call("_getw", file), -1);
  assert.equal(await call("_feof", file), 1);
});

test("fwide, setbuf family, fpurge and ctermid keep their documented results", async () => {
  const env = fixture("misc", memoryStorage());
  const { call, heap } = env;
  const file = await open(env, "/tmp/misc", "w+", "ab");
  assert.equal(await call("_fwide", file, 0), 0);
  assert.equal(await call("_fwide", file, -5), -1);
  assert.equal(await call("_fwide", file, 1), -1);
  assert.equal(await call("_setbuf", file, 0), 0);
  await call("_fgetc", file);
  await call("_ungetc", 97, file);
  assert.equal(await call("_fpurge", file), 0);
  assert.equal(await call("_fgetc", file), 98);
  const buffer = heap.zero(16);
  assert.equal(await call("_ctermid", buffer), buffer);
  assert.equal(text(env, buffer, 8), "/dev/tty");
  assert.equal(await call("_ctermid_r", 0), 0);
  const name = await call("_tempnam", 0, heap.string("pre"));
  assert.match(text(env, name, 14), /^\/tmp\/pre/);
});

test("pread, pwrite and the vector calls leave the descriptor offset alone", async () => {
  const env = fixture("positional", memoryStorage());
  const { call, heap, cpu } = env;
  const fd = await call("_open", heap.string("/tmp/positional"), 0x202, 0o644);
  const data = heap.zero(8);
  cpu.write(data, new TextEncoder().encode("abcdefgh"));
  assert.equal(await call("_pwrite", fd, data, 8, 0, 0), 8);
  assert.equal(await call("_lseek", fd, 0, 0, 1), 0n);
  const out = heap.zero(8);
  assert.equal(await call("_pread", fd, out, 3, 2, 0), 3);
  assert.equal(text(env, out, 3), "cde");
  assert.equal(await call("_pread", fd, out, 3, 0xffffffff, 0xffffffff), -1);
  assert.equal(env.errno(), 22);
  assert.equal(await call("_pread", fd, out, 4, 6, 0), 2);
  assert.equal(await call("_lseek", fd, 0, 0, 1), 0n);
  const vectors = heap.zero(16),
    left = heap.zero(2),
    right = heap.zero(3);
  const view = new DataView(cpu.read(vectors, 16).buffer);
  [left, 2, right, 3].forEach((value, index) => view.setUint32(index * 4, value, true));
  cpu.write(vectors, new Uint8Array(view.buffer));
  assert.equal(await call("_readv", fd, vectors, 2), 5);
  assert.equal(text(env, left, 2) + text(env, right, 3), "abcde");
  assert.equal(await call("_writev", fd, vectors, 2), 5);
  assert.equal(await call("_pread", fd, out, 8, 0, 0), 8);
  assert.equal(text(env, out, 8), "abcdeabc");
  assert.equal(await call("_readv", fd, vectors, 0), -1);
  assert.equal(await call("_pread", 0, out, 1, 0, 0), -1);
  assert.equal(env.errno(), 29);
});

test("ftruncate and truncate shrink, extend and zero the cut region", async () => {
  const storage = memoryStorage();
  const env = fixture("truncate", storage);
  const { call, heap, cpu } = env;
  const path = heap.string("/tmp/cut");
  const fd = await call("_open", path, 0x202, 0o644);
  const data = heap.zero(16);
  cpu.write(data, new Uint8Array(1).fill(7));
  assert.equal(await call("_write", fd, data, 4), 4);
  assert.equal(await call("_ftruncate", fd, 2, 0), 0);
  assert.equal(await call("_ftruncate", fd, 6, 0), 0);
  const out = heap.zero(8);
  assert.equal(await call("_pread", fd, out, 8, 0, 0), 6, `errno ${env.errno()}`);
  assert.deepEqual([...cpu.read(out, 6)], [7, 0, 0, 0, 0, 0]);
  assert.equal(await call("_truncate", path, 1, 0), 0);
  assert.equal(await call("_pread", fd, out, 8, 0, 0), 1);
  assert.equal(await call("_ftruncate", fd, 0xffffffff, 0xffffffff), -1);
  assert.equal(env.errno(), 22);
  assert.equal(await call("_truncate", heap.string("/tmp/none"), 0, 0), -1);
  assert.equal(env.errno(), 2);
  assert.equal(await call("_truncate", heap.string("/tmp"), 0, 0), -1);
  assert.equal(env.errno(), 21);
  const ro = await call("_open", path, 0);
  assert.equal(await call("_ftruncate", ro, 0, 0), -1);
  assert.equal(env.errno(), 22);
  await env.files.closeFiles();
});

test("lstat agrees with stat on saved files", async () => {
  const env = fixture("lstat", memoryStorage());
  const { call, heap } = env;
  await open(env, "/tmp/l", "w", "xyz");
  const a = heap.zero(128),
    b = heap.zero(128);
  assert.equal(await call("_stat", heap.string("/tmp/l"), a), 0);
  assert.equal(await call("_lstat", heap.string("/tmp/l"), b), 0);
  assert.deepEqual(env.cpu.read(a, 128), env.cpu.read(b, 128));
  assert.equal(await call("_lstat", heap.string("/tmp/nope"), b), -1);
  assert.equal(env.errno(), 2);
});

test("funopen routes reads, writes, seeks and close to guest callbacks", async () => {
  const calls = [];
  const backing = new TextEncoder().encode("hello world");
  let position = 0;
  let env;
  const guest = async (target, args) => {
    calls.push([target, ...args]);
    if (target === 1) {
      const count = Math.min(args[2], backing.length - position);
      env.cpu.write(args[1], backing.slice(position, position + count));
      position += count;
      return count;
    }
    if (target === 3) {
      position = args[1];
      return position;
    }
    if (target === 4) return 0;
    return -1;
  };
  env = fixture("funopen", memoryStorage(), undefined, undefined, undefined, guest);
  const { call } = env;
  assert.equal(await call("_funopen", 9, 0, 0, 0, 0), 0);
  assert.equal(env.errno(), 22);
  const file = await call("_funopen", 5, 1, 0, 3, 4);
  assert.notEqual(file, 0);
  assert.equal(await call("_fgetc", file), 104);
  assert.equal(await call("_fseek", file, 6, 0), 0);
  const out = env.heap.zero(8);
  assert.equal(await call("_fread", out, 1, 5, file), 5);
  assert.equal(text(env, out, 5), "world");
  assert.equal(await call("_fputc", 65, file), -1);
  assert.equal(await call("_fclose", file), 0);
  assert.deepEqual(calls.at(-1), [4, 5]);
});
