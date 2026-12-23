import { expect, test } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { Heap, read32, write32 } from "../../memory/guest-memory";
import { STACK_LEVELS } from "../runtime/stack-levels";
import { classRegistry } from "./class-registry";
import { guestAccess } from "./guest-access";
import { objectOwnership } from "./object-ownership";

const GUEST_DEALLOC = 0x9001,
  LINK = 4,
  LEVELS = 20_000;

/** Objects that own the next one: Link frees itself in the host, GuestLink in guest code. */
async function setup() {
  const cpu = await createCPU(),
    heap = new Heap(cpu);
  const finish = (self: number) => {
    const next = read32(cpu, self + LINK);
    ownership.destroy(self);
    return next;
  };
  const guest = {
    cpu,
    heap,
    threads: undefined,
    callGuest: async (_entry: number, [self = 0]: number[]) => {
      await ownership.releaseFromHost(finish(self));
      return 0;
    },
  };
  const memory = guestAccess(guest),
    registry = classRegistry(memory, heap),
    ownership = objectOwnership(guest, memory, registry);
  const link = registry.hostClass("Link", null, 2 * LINK),
    guestLink = registry.hostClass("GuestLink", null, 2 * LINK);
  registry.method("Link", false, "dealloc", (self) => {
    const token = ownership.poolPush(),
      next = finish(self);
    if (next) ownership.autorelease(next);
    return ownership.poolDrain(token);
  });
  registry.method("GuestLink", false, "dealloc", GUEST_DEALLOC);
  /** Links `length` objects in front of `next` and gives the first. */
  const chain = (length: number, next = 0, type = link): number => {
    let first = next;
    for (let index = 0; index < length; index++) {
      const self = ownership.alloc(type);
      write32(cpu, self + LINK, first);
      first = self;
    }
    return first;
  };
  /** Empties a pool that holds these objects. */
  const drain = (...objects: number[]) => {
    const token = ownership.poolPush();
    for (const self of objects) ownership.autorelease(self);
    return ownership.poolDrain(token);
  };
  return { ownership, chain, drain, guestLink };
}

test("releases of host objects end at once however deeply they nest", async () => {
  const { ownership, chain, drain } = await setup();
  expect(drain(chain(LEVELS), chain(STACK_LEVELS), chain(STACK_LEVELS + 1))).toBeUndefined();
  expect(ownership.owned.size).toBe(0);
});

test("a deep release leaves an object that others retain", async () => {
  const { ownership, chain, drain } = await setup();
  const kept = chain(1);
  ownership.retain(kept);
  expect(drain(chain(2 * STACK_LEVELS, kept))).toBeUndefined();
  expect([...ownership.owned.keys()]).toEqual([kept]);
  expect(ownership.owned.get(kept)?.count).toBe(1);
});

test("a deep release waits for a dealloc in guest code", async () => {
  const { ownership, chain, drain, guestLink } = await setup();
  for (const depth of [0, 1, STACK_LEVELS - 1, STACK_LEVELS, 3 * STACK_LEVELS]) {
    const inner = chain(1, chain(2 * STACK_LEVELS), guestLink);
    const pending = drain(chain(depth, inner));
    expect(pending).toBeInstanceOf(Promise);
    await pending;
    expect(ownership.owned.size).toBe(0);
  }
});
