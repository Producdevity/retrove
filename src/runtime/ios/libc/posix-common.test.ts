import { describe, expect, test } from "vite-plus/test";
import { read32, readString, write32 } from "../../memory/guest-memory";
import { fixture } from "./posix-fixture";

const PAGE = 4096;
const ESRCH = 3;
const EPERM = 1;
const EACCES = 13;
const EINVAL = 22;
const ENOTTY = 25;
const ECHILD = 10;
const SIGUSR1 = 30;
const SIGKILL = 9;
const SIGTERM = 15;
const HANDLER = 0x7000;
const MAIN_THREAD = 1;

describe("environment", () => {
  test("setenv, getenv, putenv and unsetenv share one environment", async () => {
    const { call, text, error } = await fixture();
    expect(await call("_getenv", text("RETROVE_X"))).toBe(0);
    expect(await call("_setenv", text("RETROVE_X"), text("one"), 0)).toBe(0);
    const first = await call("_getenv", text("RETROVE_X"));
    expect(first).not.toBe(0);
    await call("_setenv", text("RETROVE_X"), text("two"), 0);
    expect(await call("_getenv", text("RETROVE_X"))).toBe(first);
    await call("_setenv", text("RETROVE_X"), text("two"), 1);
    expect(await call("_putenv", text("RETROVE_Y=three"))).toBe(0);
    expect(await call("_getenv", text("RETROVE_Y"))).not.toBe(0);
    expect(await call("_setenv", text("A=B"), text("v"), 1)).toBe(-1);
    expect(error()).toBe(EINVAL);
    expect(await call("_unsetenv", text("RETROVE_X"))).toBe(0);
    expect(await call("_getenv", text("RETROVE_X"))).toBe(0);
  });
});

describe("signals", () => {
  test("sigaction handlers run on kill and blocked signals wait for unblocking", async () => {
    const { cpu, heap, call, calls } = await fixture();
    const action = heap.zero(12),
      set = heap.zero(4);
    write32(cpu, action, HANDLER);
    expect(await call("_sigaction", SIGUSR1, action, 0)).toBe(0);
    expect(await call("_kill", 1, SIGUSR1)).toBe(0);
    expect(calls.filter(([target]) => target === HANDLER)).toHaveLength(1);
    await call("_sigemptyset", set);
    await call("_sigaddset", set, SIGUSR1);
    expect(await call("_sigismember", set, SIGUSR1)).toBe(1);
    expect(await call("_sigprocmask", 1, set, 0)).toBe(0);
    await call("_kill", 1, SIGUSR1);
    expect(calls.filter(([target]) => target === HANDLER)).toHaveLength(1);
    const pending = heap.zero(4);
    expect(await call("_sigpending", pending)).toBe(0);
    expect(read32(cpu, pending)).not.toBe(0);
    await call("_sigprocmask", 2, set, 0);
    expect(calls.filter(([target]) => target === HANDLER)).toHaveLength(2);
  });

  test("kill and pthread_kill report unknown targets and invalid signals", async () => {
    const { call, error } = await fixture();
    expect(await call("_kill", 1, 0)).toBe(0);
    expect(await call("_kill", 4242, 0)).toBe(-1);
    expect(error()).toBe(ESRCH);
    expect(await call("_kill", -1, SIGTERM)).toBe(-1);
    expect(error()).toBe(EPERM);
    expect(await call("_kill", 1, 99)).toBe(-1);
    expect(error()).toBe(EINVAL);
    expect(await call("_pthread_kill", MAIN_THREAD, 0)).toBe(0);
    expect(await call("_pthread_kill", 77, 0)).toBe(ESRCH);
    expect(await call("_pthread_kill", MAIN_THREAD, 99)).toBe(EINVAL);
  });

  test("SIGKILL cannot be caught", async () => {
    const { heap, call, error } = await fixture();
    const action = heap.zero(12);
    expect(await call("_sigaction", SIGKILL, action, 0)).toBe(-1);
    expect(error()).toBe(EINVAL);
  });
});

describe("process identity and failures", () => {
  test("reports the mobile user, parent and priority ranges", async () => {
    const { cpu, heap, call, error, text } = await fixture();
    for (const name of ["_getuid", "_geteuid", "_getgid", "_getegid"])
      expect(await call(name)).toBe(501);
    expect(await call("_getppid")).toBe(1);
    expect(await call("_getpgrp")).toBe(await call("_getpid"));
    expect(await call("_getpgid", 4242)).toBe(-1);
    expect(error()).toBe(ESRCH);
    expect(await call("_sched_get_priority_min", 1)).toBe(15);
    expect(await call("_sched_get_priority_max", 1)).toBe(47);
    expect(readString(cpu, await call("_getprogname"))).toBe("Game");
    await call("_setprogname", text("/a/b/Other"));
    expect(readString(cpu, await call("_getprogname"))).toBe("Other");
    expect(await call("_umask", 0o77)).toBe(0o22);
    expect(await call("_umask", 0o22)).toBe(0o77);
    expect(await call("_isatty", 1)).toBe(0);
    expect(error()).toBe(ENOTTY);
    expect(await call("_getpriority", 0, 0)).toBe(0);
    expect(await call("_setpriority", 0, 0, -5)).toBe(-1);
    expect(error()).toBe(EACCES);
    const usage = heap.zero(72);
    expect(await call("_getrusage", 0, usage)).toBe(0);
    expect(await call("_getrusage", 5, usage)).toBe(-1);
    expect(error()).toBe(EINVAL);
    expect(readString(cpu, await call("_getlogin"))).toBe("mobile");
  });

  test("process creation fails honestly in the sandbox", async () => {
    const { call, error, text } = await fixture();
    expect(await call("_fork")).toBe(-1);
    expect(error()).toBe(EPERM);
    expect(await call("_execv", text("/bin/ls"), 0)).toBe(-1);
    expect(await call("_popen", text("ls"), text("r"))).toBe(0);
    expect(error()).toBe(EPERM);
    expect(await call("_popen", text("ls"), text("x"))).toBe(0);
    expect(error()).toBe(EINVAL);
    expect(await call("_pclose", 0)).toBe(-1);
    expect(error()).toBe(ECHILD);
  });
});

describe("memory", () => {
  test("malloc zones, valloc, reallocf and good sizes", async () => {
    const { cpu, call } = await fixture();
    expect(await call("_malloc_good_size", 1)).toBe(16);
    expect(await call("_malloc_good_size", 17)).toBe(32);
    const zone = await call("_malloc_default_zone");
    expect(await call("_malloc_default_zone")).toBe(zone);
    const block = await call("_malloc_zone_malloc", zone, 40);
    expect(await call("_malloc_zone_from_ptr", block)).toBe(zone);
    await call("_malloc_zone_free", zone, block);
    expect(await call("_malloc_zone_from_ptr", block)).toBe(0);
    const own = await call("_malloc_create_zone", 4096, 0);
    const kept = await call("_malloc_zone_calloc", own, 4, 8);
    expect(await call("_malloc_zone_from_ptr", kept)).toBe(own);
    await call("_malloc_destroy_zone", own);
    expect(await call("_malloc_zone_from_ptr", kept)).toBe(0);
    expect((await call("_valloc", 100)) % PAGE).toBe(0);
    const grown = await call("_reallocf", 0, 32);
    cpu.write(grown, Uint8Array.of(7));
    const moved = await call("_reallocf", grown, 4096);
    expect(cpu.read(moved, 1)[0]).toBe(7);
  });

  test("NSZone and page functions use the malloc zones", async () => {
    const { cpu, call } = await fixture();
    const zone = await call("_NSDefaultMallocZone");
    expect(zone).toBe(await call("_malloc_default_zone"));
    const block = await call("_NSZoneMalloc", 0, 24);
    expect(await call("_NSZoneFromPointer", block)).toBe(zone);
    cpu.write(block, Uint8Array.of(9));
    const grown = await call("_NSZoneRealloc", zone, block, 4096);
    expect(cpu.read(grown, 1)[0]).toBe(9);
    await call("_NSZoneFree", 0, grown);
    expect(await call("_NSZoneFromPointer", grown)).toBe(0);
    const own = await call("_NSCreateZone", PAGE, PAGE, 1);
    const kept = await call("_NSZoneCalloc", own, 2, 8);
    expect(await call("_NSZoneFromPointer", kept)).toBe(own);
    await call("_NSRecycleZone", own);
    expect(await call("_NSZoneFromPointer", kept)).toBe(0);
    expect([await call("_NSPageSize"), await call("_NSLogPageSize")]).toEqual([PAGE, 12]);
    expect(await call("_NSRoundUpToMultipleOfPageSize", PAGE + 1)).toBe(2 * PAGE);
    expect(await call("_NSRoundDownToMultipleOfPageSize", PAGE + 1)).toBe(PAGE);
    const pages = await call("_NSAllocateMemoryPages", 10);
    expect(pages % PAGE).toBe(0);
    cpu.write(pages, Uint8Array.of(5, 6));
    const copy = await call("_NSAllocateMemoryPages", PAGE);
    await call("_NSCopyMemoryPages", pages, copy, 2);
    expect([...cpu.read(copy, 3)]).toEqual([5, 6, 0]);
    await call("_NSDeallocateMemoryPages", pages, PAGE);
    expect(await call("_NSRealMemoryAvailable")).toBeGreaterThan(0);
  });

  test("memset_pattern fills repeat the pattern and truncate the tail", async () => {
    const { cpu, heap, call } = await fixture();
    const pattern = heap.zero(16),
      target = heap.zero(32);
    cpu.write(pattern, Uint8Array.of(1, 2, 3, 4));
    await call("_memset_pattern4", target, pattern, 10);
    expect([...cpu.read(target, 11)]).toEqual([1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 0]);
    cpu.write(pattern, Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8));
    await call("_memset_pattern8", target, pattern, 9);
    expect([...cpu.read(target, 9)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 1]);
  });

  test("protection calls validate ranges and the cache calls keep code intact", async () => {
    const { cpu, heap, call, error } = await fixture();
    const base = heap.alloc(2 * PAGE, PAGE);
    expect(await call("_mprotect", base, PAGE, 3)).toBe(0);
    expect(await call("_mprotect", base + 1, PAGE, 3)).toBe(-1);
    expect(error()).toBe(EINVAL);
    expect(await call("_mprotect", 0x70000000, PAGE, 3)).toBe(-1);
    expect(await call("_madvise", base, PAGE, 0)).toBe(0);
    expect(await call("_madvise", base, PAGE, 99)).toBe(-1);
    expect(await call("_posix_madvise", base, PAGE, 99)).toBe(EINVAL);
    expect(await call("_mlock", base, PAGE)).toBe(0);
    cpu.write(base, Uint8Array.of(9, 8, 7));
    await call("_sys_icache_invalidate", base, 3);
    await call("_sys_dcache_flush", base, 3);
    expect([...cpu.read(base, 3)]).toEqual([9, 8, 7]);
  });
});

describe("mach", () => {
  test("error strings, port references and host information", async () => {
    const { cpu, heap, call } = await fixture();
    expect(readString(cpu, await call("_mach_error_string", 0))).toBe("(os/kern) successful");
    expect(readString(cpu, await call("_mach_error_string", 4))).toBe("(os/kern) invalid argument");
    expect(readString(cpu, await call("_mach_error_string", 999))).toBe("unknown error code");
    const host = await call("_mach_host_self");
    const info = heap.zero(64),
      count = heap.zero(4);
    write32(cpu, count, 12);
    expect(await call("_host_info", host, 1, info, count)).toBe(0);
    expect(read32(cpu, count)).toBe(12);
    write32(cpu, count, 3);
    expect(await call("_host_info", host, 1, info, count)).toBe(5);
    expect(await call("_host_info", host, 99, info, count)).toBe(4);
    write32(cpu, count, 38);
    expect(await call("_host_statistics64", host, 4, info, count)).toBe(0);
    expect(read32(cpu, info)).toBeGreaterThan(0);
    const thread = await call("_mach_thread_self");
    expect(await call("_mach_port_deallocate", 2, thread)).toBe(0);
    expect(await call("_mach_port_deallocate", 2, 0xdead)).toBe(15);
  });
});
