import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { memoryStorage } from "./memory-storage.mjs";
import { fixture } from "./files-cases.mjs";

const word = (env, pointer) => new DataView(env.cpu.read(pointer, 4).buffer).getUint32(0, true);
const cstring = (env, pointer) => {
  const bytes = [];
  for (let at = pointer; env.cpu.read(at, 1)[0]; at++) bytes.push(env.cpu.read(at, 1)[0]);
  return new TextDecoder().decode(Uint8Array.from(bytes));
};
const paths = (env, glob) =>
  Array.from({ length: word(env, glob) }, (_, i) =>
    cstring(env, word(env, word(env, glob + 16) + (word(env, glob + 8) + i) * 4)),
  );

async function populate(env) {
  const { call, heap } = env;
  await call("_mkdir", heap.string("/tmp/g"));
  await call("_mkdir", heap.string("/tmp/g/sub"));
  for (const name of ["b.txt", "a.txt", "c.png", ".hidden", "sub/d.txt"])
    await call("_close", await call("_open", heap.string(`/tmp/g/${name}`), 0x602));
}

test("glob matches sorted, hides dotfiles and recurses through directory segments", async () => {
  const env = fixture("glob", memoryStorage());
  await populate(env);
  const { call, heap } = env;
  const glob = heap.zero(44);
  assert.equal(await call("_glob", heap.string("/tmp/g/*.txt"), 0, 0, glob), 0);
  assert.deepEqual(paths(env, glob), ["/tmp/g/a.txt", "/tmp/g/b.txt"]);
  assert.equal(word(env, glob + 4), 2);
  assert.equal(await call("_glob", heap.string("/tmp/g/*/*.txt"), 0x1, 0, glob), 0);
  assert.deepEqual(paths(env, glob), ["/tmp/g/a.txt", "/tmp/g/b.txt", "/tmp/g/sub/d.txt"]);
  assert.equal(word(env, glob + 4), 1);
  assert.equal(await call("_glob", heap.string("/tmp/g/.h*"), 0, 0, glob), 0);
  assert.deepEqual(paths(env, glob), ["/tmp/g/.hidden"]);
  assert.equal(await call("_glob", heap.string("/tmp/g/?.[pt]*"), 0, 0, glob), 0);
  assert.deepEqual(paths(env, glob), ["/tmp/g/a.txt", "/tmp/g/b.txt", "/tmp/g/c.png"]);
  await call("_globfree", glob);
  assert.equal(word(env, glob + 16), 0);
});

test("glob marks directories, expands braces and tilde, and reports no match", async () => {
  const env = fixture("glob-flags", memoryStorage());
  await populate(env);
  const { call, heap } = env;
  const glob = heap.zero(44);
  assert.equal(await call("_glob", heap.string("/tmp/g/s*"), 0x8, 0, glob), 0);
  assert.deepEqual(paths(env, glob), ["/tmp/g/sub/"]);
  assert.equal(await call("_glob", heap.string("/tmp/g/{c.png,a.txt,nope}"), 0x80, 0, glob), 0);
  assert.deepEqual(paths(env, glob), ["/tmp/g/c.png", "/tmp/g/a.txt"]);
  assert.equal(await call("_glob", heap.string("~/tmp/g/a.*"), 0x800, 0, glob), 0);
  assert.deepEqual(paths(env, glob), ["/tmp/g/a.txt"]);
  assert.equal(await call("_glob", heap.string("/tmp/g/*.zip"), 0, 0, glob), -3);
  assert.equal(await call("_glob", heap.string("/tmp/g/*.zip"), 0x10, 0, glob), 0);
  assert.deepEqual(paths(env, glob), ["/tmp/g/*.zip"]);
  assert.equal(await call("_glob", heap.string("/tmp/g/plain"), 0x200, 0, glob), 0);
  assert.deepEqual(paths(env, glob), ["/tmp/g/plain"]);
  assert.equal(await call("_glob", heap.string("/tmp/g/a.txt/"), 0, 0, glob), -3);
  assert.equal(await call("_glob", heap.string("/tmp/g/sub/"), 0, 0, glob), 0);
  assert.deepEqual(paths(env, glob), ["/tmp/g/sub/"]);
});

test("glob offsets and errfunc abort", async () => {
  const seen = [];
  const env = fixture("glob-offset", memoryStorage(), undefined, undefined, undefined, async (target, args) => {
    seen.push([target, cstring(env, args[0]), args[1]]);
    return 1;
  });
  await populate(env);
  const { call, heap, cpu } = env;
  const glob = heap.zero(44);
  cpu.write(glob + 8, Uint8Array.of(2, 0, 0, 0));
  assert.equal(await call("_glob", heap.string("/tmp/g/a*"), 0x2, 0, glob), 0);
  const vector = word(env, glob + 16);
  assert.equal(word(env, vector), 0);
  assert.equal(word(env, vector + 4), 0);
  assert.equal(cstring(env, word(env, vector + 8)), "/tmp/g/a.txt");
  assert.equal(await call("_glob", heap.string("/nowhere/*/x"), 0, 0x700, heap.zero(44)), -2);
  assert.deepEqual(seen, [[0x700, "/nowhere", 13]]);
  assert.equal(await call("_glob", heap.string("/nowhere/*"), 0x4, 0, glob), -2);
});
