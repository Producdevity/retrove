import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { UnmappedAccess } from "../src/runtime/memory/unmapped-access.ts";
import { memoryStorage } from "./memory-storage.mjs";
import { fixture } from "./files-cases.mjs";

const word = (env, pointer) => new DataView(env.cpu.read(pointer, 4).buffer).getUint32(0, true);
const cstring = (env, pointer) => {
  const bytes = [];
  for (let at = pointer; env.cpu.read(at, 1)[0]; at++) bytes.push(env.cpu.read(at, 1)[0]);
  return new TextDecoder().decode(Uint8Array.from(bytes));
};
const modeOf = async (env, path) => {
  const buffer = env.heap.zero(108);
  assert.equal(await env.call("_stat", env.heap.string(path), buffer), 0);
  return new DataView(env.cpu.read(buffer, 108).buffer).getUint16(4, true);
};
async function create(env, path, content = "") {
  const fd = await env.call("_open", env.heap.string(path), 0x602);
  assert.ok(fd >= 0);
  if (content) {
    const bytes = new TextEncoder().encode(content);
    const buffer = env.heap.zero(bytes.length);
    env.cpu.write(buffer, bytes);
    await env.call("_write", fd, buffer, bytes.length);
  }
  return fd;
}

test("mkstemp family fills the template and creates private entries", async () => {
  const env = fixture("temporary", memoryStorage());
  const { call, heap } = env;
  const template = heap.string("/tmp/work-XXXXXX");
  const fd = await call("_mkstemp", template);
  assert.ok(fd >= 3);
  const name = cstring(env, template);
  assert.match(name, /^\/tmp\/work-[A-Za-z0-9]{6}$/);
  assert.equal((await modeOf(env, name)) & 0o7777, 0o600);
  const suffixed = heap.string("/tmp/pic-XXXXXX.png");
  assert.ok((await call("_mkstemps", suffixed, 4)) >= 3);
  assert.match(cstring(env, suffixed), /^\/tmp\/pic-[A-Za-z0-9]{6}\.png$/);
  const folder = heap.string("/tmp/dir.XXXXXXXX");
  assert.equal(await call("_mkdtemp", folder), folder);
  assert.equal((await modeOf(env, cstring(env, folder))) & 0o7777, 0o700);
  const short = heap.string("/tmp/short-XXX");
  assert.equal(await call("_mkstemp", short), -1);
  assert.equal(env.errno(), 22);
  assert.equal(cstring(env, short), "/tmp/short-XXX");
  assert.equal(await call("_mkstemps", heap.string("/tmp/a-XXXXXX"), -1), -1);
  const unique = heap.string("/tmp/probe-XXXXXX");
  assert.equal(await call("_mktemp", unique), unique);
  assert.equal(await call("_access", unique, 0), -1);
  const missing = heap.string("/nowhere/x-XXXXXX");
  assert.equal(await call("_mkstemp", missing), -1);
  assert.equal(env.errno(), 13);
});

test("realpath, links and special files fail honestly", async () => {
  const env = fixture("links", memoryStorage());
  const { call, heap } = env;
  await create(env, "/tmp/real");
  const out = heap.zero(1024);
  assert.equal(await call("_realpath", heap.string("/tmp/./sub/../real"), out), out);
  assert.equal(cstring(env, out), "/tmp/real");
  const allocated = await call("_realpath", heap.string("/tmp//real"), 0);
  assert.equal(cstring(env, allocated), "/tmp/real");
  assert.equal(await call("_realpath", heap.string("/tmp/none"), out), 0);
  assert.equal(env.errno(), 2);
  assert.equal(await call("_readlink", heap.string("/tmp/real"), out, 64), -1);
  assert.equal(env.errno(), 22);
  assert.equal(await call("_readlink", heap.string("/tmp/none"), out, 64), -1);
  assert.equal(env.errno(), 2);
  assert.equal(await call("_symlink", heap.string("/tmp/real"), heap.string("/tmp/real")), -1);
  assert.equal(env.errno(), 17);
  assert.equal(await call("_symlink", heap.string("/tmp/real"), heap.string("/tmp/s")), -1);
  assert.equal(env.errno(), 45);
  assert.equal(await call("_link", heap.string("/tmp/none"), heap.string("/tmp/l")), -1);
  assert.equal(env.errno(), 2);
  assert.equal(await call("_link", heap.string("/tmp/real"), heap.string("/tmp/l")), -1);
  assert.equal(env.errno(), 45);
  assert.equal(await call("_mkfifo", heap.string("/tmp/p"), 0o600), -1);
  assert.equal(env.errno(), 45);
  assert.equal(await call("_mkfifo", heap.string("/tmp/real"), 0o600), -1);
  assert.equal(env.errno(), 17);
  assert.equal(await call("_mknod", heap.string("/tmp/n"), 0o100644, 0), -1);
  assert.equal(env.errno(), 1);
});

test("fchmod, futimes, utime and chown change saved metadata", async () => {
  const env = fixture("metadata", memoryStorage());
  const { call, heap, cpu } = env;
  const fd = await create(env, "/tmp/meta", "abc");
  assert.equal(await call("_fchmod", fd, 0o640), 0);
  assert.equal((await modeOf(env, "/tmp/meta")) & 0o777, 0o640);
  const times = heap.zero(16);
  cpu.write(times, Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0));
  assert.equal(await call("_futimes", fd, times), 0);
  const stat = heap.zero(108);
  assert.equal(await call("_fstat", fd, stat), 0);
  const view = () => new DataView(cpu.read(stat, 108).buffer);
  assert.equal(view().getInt32(36, true), 100);
  const buffer = heap.zero(8);
  cpu.write(buffer, Uint8Array.of(5, 0, 0, 0, 200, 0, 0, 0));
  assert.equal(await call("_utime", heap.string("/tmp/meta"), buffer), 0);
  await call("_stat", heap.string("/tmp/meta"), stat);
  assert.equal(view().getInt32(36, true), 200);
  assert.equal(await call("_chown", heap.string("/tmp/meta"), 0xffffffff, 0xffffffff), 0);
  assert.equal(await call("_fchown", fd, 501, 501), 0);
  assert.equal(await call("_chown", heap.string("/tmp/meta"), 7, 0xffffffff), -1);
  assert.equal(env.errno(), 1);
  assert.equal(await call("_fchmod", 999, 0o600), -1);
  assert.equal(env.errno(), 9);
  assert.equal(await call("_lutimes", heap.string("/tmp/none"), 0), -1);
  assert.equal(env.errno(), 2);
});

test("statvfs, fstatfs and pathconf describe the volume", async () => {
  const env = fixture("volume", memoryStorage());
  const { call, heap, cpu } = env;
  const fd = await create(env, "/tmp/vol");
  const out = heap.zero(64);
  assert.equal(await call("_statvfs", heap.string("/tmp"), out), 0);
  const view = new DataView(cpu.read(out, 44).buffer);
  assert.equal(view.getUint32(0, true), 4096);
  assert.ok(view.getUint32(8, true) > view.getUint32(12, true));
  assert.equal(view.getUint32(36, true) & 1, 0);
  assert.equal(view.getUint32(40, true), 255);
  assert.equal(await call("_fstatvfs", fd, out), 0);
  assert.equal(await call("_fstatfs", fd, heap.zero(2200)), 0);
  assert.equal(await call("_pathconf", heap.string("/tmp"), 4), 255);
  assert.equal(await call("_fpathconf", fd, 5), 1024);
  assert.equal(await call("_fpathconf", fd, 17), -1);
  assert.equal(await call("_pathconf", heap.string("/tmp"), 99), -1);
  assert.equal(env.errno(), 22);
  assert.equal(await call("_statvfs", heap.string("/tmp/none"), out), -1);
  assert.equal(env.errno(), 2);
});

test("flock is advisory per open file and blocked callers wait", async () => {
  const env = fixture("flock", memoryStorage());
  const { call, heap } = env;
  await create(env, "/tmp/lock");
  const first = await call("_open", heap.string("/tmp/lock"), 2);
  const second = await call("_open", heap.string("/tmp/lock"), 2);
  assert.equal(await call("_flock", first, 2), 0);
  assert.equal(await call("_flock", second, 2 | 4), -1);
  assert.equal(env.errno(), 35);
  const waiting = await call("_flock", second, 1);
  assert.equal(typeof waiting.wait, "function");
  assert.equal(waiting.wait(), undefined);
  assert.equal(await call("_flock", first, 8), 0);
  assert.equal(waiting.wait(), 0);
  assert.equal(await call("_flock", first, 1), 0);
  assert.equal(await call("_close", second), 0);
  assert.equal(await call("_flock", first, 2 | 4), 0);
  assert.equal(await call("_flock", first, 3), -1);
  assert.equal(env.errno(), 22);
  assert.equal(await call("_lockf", first, 1, 0), 0);
  assert.equal(await call("_lockf", first, 7, 0), -1);
  assert.equal(await call("_flock", 999, 1), -1);
  assert.equal(env.errno(), 9);
});

test("directory streams rewind, seek, tell and read by value", async () => {
  const env = fixture("dirs", memoryStorage());
  const { call, heap } = env;
  await call("_mkdir", heap.string("/tmp/d"));
  for (const name of ["b", "a", "c"]) await create(env, `/tmp/d/${name}`);
  const dir = await call("_opendir", heap.string("/tmp/d"));
  const entry = heap.zero(1048),
    result = heap.zero(4);
  const names = [];
  for (;;) {
    assert.equal(await call("_readdir_r", dir, entry, result), 0);
    if (!word(env, result)) break;
    assert.equal(word(env, result), entry);
    names.push(cstring(env, entry + 21));
  }
  assert.deepEqual(names.slice(0, 2), [".", ".."]);
  assert.deepEqual(names.slice(2).sort(), ["a", "b", "c"]);
  await call("_rewinddir", dir);
  assert.equal(await call("_telldir", dir), 0);
  await call("_readdir", dir);
  await call("_readdir", dir);
  const mark = await call("_telldir", dir);
  assert.equal(mark, 2);
  const third = cstring(env, (await call("_readdir", dir)) + 21);
  await call("_seekdir", dir, mark);
  assert.equal(cstring(env, (await call("_readdir", dir)) + 21), third);
  await create(env, "/tmp/d/z");
  await call("_rewinddir", dir);
  let count = 0;
  while (await call("_readdir", dir)) count++;
  assert.equal(count, 6);
  const fd = await call("_dirfd", dir);
  assert.ok(fd >= 3);
  assert.equal(await call("_dirfd", dir), fd);
  assert.equal(await call("_read", fd, heap.zero(4), 4), -1);
  assert.equal(env.errno(), 21);
  assert.equal(await call("_fchdir", fd), 0);
  assert.equal(await call("_access", heap.string("a"), 0), 0);
  assert.equal(await call("_fchdir", await create(env, "/tmp/plain")), -1);
  assert.equal(env.errno(), 20);
  assert.equal(await call("_closedir", dir), 0);
  assert.equal(await call("_readdir_r", dir, entry, result), 9);
});

test("scandir filters and sorts through guest callbacks, alphasort compares names", async () => {
  const calls = [];
  const holder = {};
  const env = fixture("scandir", memoryStorage(), undefined, undefined, undefined, async (target, args) => {
    calls.push(target);
    if (target === 0x100) return holder.files._alphasort((i) => args[i] ?? 0);
    if (target === 0x200) return cstring(env, args[0] + 21).startsWith("k") ? 1 : 0;
    throw new Error("unexpected target");
  });
  holder.files = env.files;
  const { call, heap } = env;
  await call("_mkdir", heap.string("/tmp/s"));
  for (const name of ["kb", "x", "ka", "kc", "Kz"]) await create(env, `/tmp/s/${name}`);
  const list = heap.zero(4);
  assert.equal(await call("_scandir", heap.string("/tmp/s"), list, 0x200, 0x100), 3);
  const names = [0, 1, 2].map((i) => cstring(env, word(env, word(env, list) + i * 4) + 21));
  assert.deepEqual(names, ["ka", "kb", "kc"]);
  assert.equal(await call("_scandir", heap.string("/tmp/s"), list, 0x200, 0), 3);
  assert.equal(await call("_scandir", heap.string("/tmp/none"), list, 0, 0), -1);
  assert.equal(env.errno(), 2);
  const left = heap.zero(4),
    right = heap.zero(4);
  const a = heap.zero(1048),
    b = heap.zero(1048);
  env.cpu.write(a + 21, new TextEncoder().encode("B\0"));
  env.cpu.write(b + 21, new TextEncoder().encode("a\0"));
  env.cpu.write(left, Uint8Array.of(a & 255, a >> 8, 0, 0));
  env.cpu.write(right, Uint8Array.of(b & 255, b >> 8, 0, 0));
  assert.ok((await call("_alphasort", left, right)) < 0);
  assert.ok(calls.length > 0);
});

test("nftw visits directories before or after their contents", async () => {
  const visits = [];
  const holder = {};
  const env = fixture("walk", memoryStorage(), undefined, undefined, undefined, async (target, args) => {
    visits.push([cstring(holder.env, args[0]), args[2], args[3] ? word(holder.env, args[3] + 4) : -1]);
    return 0;
  });
  holder.env = env;
  const { call, heap } = env;
  await call("_mkdir", heap.string("/tmp/w"));
  await call("_mkdir", heap.string("/tmp/w/inner"));
  await create(env, "/tmp/w/inner/leaf");
  await create(env, "/tmp/w/top");
  assert.equal(await call("_nftw", heap.string("/tmp/w"), 1, 8, 0), 0);
  const order = visits.map(([path, kind]) => `${path}:${kind}`);
  assert.equal(order[0], "/tmp/w:1");
  assert.deepEqual([...order].sort(), ["/tmp/w/inner/leaf:0", "/tmp/w/inner:1", "/tmp/w/top:0", "/tmp/w:1"].sort());
  assert.equal(visits.find(([path]) => path === "/tmp/w/inner/leaf")[2], 2);
  visits.length = 0;
  assert.equal(await call("_nftw", heap.string("/tmp/w"), 1, 8, 4), 0);
  assert.equal(visits.at(-1).slice(0, 2).join(":"), "/tmp/w:3");
  visits.length = 0;
  assert.equal(await call("_ftw", heap.string("/tmp/w/none"), 1, 8), 0);
  assert.equal(visits[0][1], 4);
  assert.equal(await call("_nftw", heap.string("/tmp/w"), 1, 0, 0), -1);
  assert.equal(env.errno(), 22);
});

test("copyfile copies data and metadata and honours its flags", async () => {
  const env = fixture("copy", memoryStorage());
  const { call, heap, cpu } = env;
  const source = await create(env, "/tmp/src", "hello copy");
  await call("_fchmod", source, 0o600);
  assert.equal(await call("_copyfile", heap.string("/tmp/src"), heap.string("/tmp/dst"), 0, 0xf), 0);
  const dst = await call("_open", heap.string("/tmp/dst"), 0);
  const buffer = heap.zero(32);
  assert.equal(await call("_read", dst, buffer, 32), 10);
  assert.equal(new TextDecoder().decode(cpu.read(buffer, 10)), "hello copy");
  assert.equal((await modeOf(env, "/tmp/dst")) & 0o777, 0o600);
  assert.equal(await call("_copyfile", heap.string("/tmp/src"), heap.string("/tmp/dst"), 0, 8 | 0x20000), -1);
  assert.equal(env.errno(), 17);
  assert.equal(await call("_copyfile", heap.string("/tmp/none"), heap.string("/tmp/o"), 0, 8), -1);
  assert.equal(env.errno(), 2);
  const state = await call("_copyfile_state_alloc");
  assert.equal(await call("_copyfile", heap.string("/tmp/src"), heap.string("/tmp/dst2"), state, 8), 0);
  const copied = heap.zero(8);
  assert.equal(await call("_copyfile_state_get", state, 8, copied), 0);
  assert.equal(word(env, copied), 10);
  assert.equal(await call("_copyfile_state_free", state), 0);
  assert.equal(await call("_copyfile", heap.string("/tmp/src"), heap.string("/tmp/moved"), 0, 8 | 0x100000), 0);
  assert.equal(await call("_access", heap.string("/tmp/src"), 0), -1);
  const from = await call("_open", heap.string("/tmp/moved"), 0);
  const to = await create(env, "/tmp/viafd");
  assert.equal(await call("_fcopyfile", from, to, 0, 8), 0);
  assert.equal(await call("_lseek", to, 0, 0, 2), 10n);
  assert.equal(await call("_copyfile", heap.string("/tmp"), heap.string("/tmp/rec"), 0, 8 | 0x8000), -1);
  assert.equal(env.errno(), 45);
});

test("extended attributes, terminals and umask report honestly", async () => {
  const env = fixture("attributes", memoryStorage());
  const { call, heap } = env;
  const fd = await create(env, "/tmp/attr");
  assert.equal(await call("_fgetxattr", fd, heap.string("user.x"), 0, 0, 0, 0), -1);
  assert.equal(env.errno(), 93);
  assert.equal(await call("_fsetxattr", fd, heap.string("user.x"), 0, 0, 0, 0), -1);
  assert.equal(env.errno(), 45);
  assert.equal(await call("_fremovexattr", fd, heap.string("user.x"), 0), -1);
  assert.equal(env.errno(), 93);
  assert.equal(await call("_listxattr", heap.string("/tmp/attr"), 0, 0, 0), 0);
  assert.equal(await call("_flistxattr", fd, 0, 0, 0), 0);
  assert.equal(await call("_isatty", fd), 0);
  assert.equal(env.errno(), 25);
  assert.equal(await call("_isatty", 999), 0);
  assert.equal(env.errno(), 9);
  assert.equal(await call("_ttyname", fd), 0);
  assert.equal(await call("_ttyname_r", fd, 0, 0), 25);
  assert.equal(await call("_ttyname_r", 999, 0, 0), 9);
  assert.equal(await call("_umask", 0o77), 0o22);
  assert.equal(await call("_umask", 0o22), 0o77);
  const buffer = heap.zero(64);
  assert.equal(await call("_getwd", buffer), buffer);
  assert.match(cstring(env, buffer), /^\//);
  assert.equal(await call("_chroot", heap.string("/tmp")), -1);
  assert.equal(env.errno(), 1);
});

test("a pipe holds what is left of a read that stopped at a bad pointer", async () => {
  const env = fixture("pipe-fault", memoryStorage());
  const { call, cpu, heap } = env;
  const ends = heap.zero(8), buffer = heap.string("abcdef"), good = cpu.write;
  await call("_pipe", ends);
  const [out, into] = [word(env, ends), word(env, ends + 4)];
  await call("_write", into, buffer, 2);
  await call("_write", into, buffer + 2, 1);
  let left = 1;
  cpu.write = (pointer, bytes) => {
    if (pointer >= buffer && !left--) throw new UnmappedAccess("write", pointer);
    good(pointer, bytes);
  };
  assert.equal(await call("_read", out, buffer, 6), -1);
  assert.equal(env.errno(), 14);
  cpu.write = good;
  assert.equal(await call("_read", out, buffer, 6), 1);
  assert.equal(cstring(env, buffer).slice(0, 1), "c");
  await call("_close", into);
  assert.equal(await call("_read", out, buffer, 6), 0);
});
