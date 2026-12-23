import { expect, test } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { Heap } from "../../memory/guest-memory";
import { STACK_LEVELS } from "../runtime/stack-levels";
import { classRegistry } from "./class-registry";
import { guestAccess } from "./guest-access";
import { objectOwnership } from "./object-ownership";

const Dealloc = 0x9001,
  Sp = 13,
  StackTop = 0x3fff_f000,
  Frame = 32,
  Depths = Array.from({ length: 2.5 * STACK_LEVELS }, (_, depth) => depth);

/**
 * Host objects that release what they hold, `List` one after another in promises and `Box` at once,
 * and `Guest`, whose dealloc runs guest code that yields before and after it releases what it holds.
 */
async function setup() {
  const cpu = await createCPU(),
    heap = new Heap(cpu),
    held = new Map<number, number[]>(),
    /** Stack pointers a running dealloc found moved after it yielded. */
    moved: number[] = [],
    /** What a release of host objects alone gave a running dealloc: never a promise. */
    drained = new Set<unknown>();
  cpu.setReg(Sp, StackTop);
  const empty = (self: number): number[] => {
    const objects = held.get(self) ?? [];
    held.delete(self);
    ownership.destroy(self);
    return objects;
  };
  const guest = {
    cpu,
    heap,
    threads: undefined,
    // Saves, runs and restores as nested guest calls do, which is right only for calls that nest.
    callGuest: async (_entry: number, [self = 0]: number[]) => {
      const state = cpu.saveState(),
        sp = cpu.getReg(Sp) - Frame;
      const check = () => {
        if (cpu.getReg(Sp) !== sp) moved.push(cpu.getReg(Sp) - sp);
      };
      cpu.setReg(Sp, sp);
      await Promise.resolve();
      check();
      const token = ownership.poolPush();
      ownership.autorelease(box([]));
      drained.add(ownership.poolDrain(token));
      for (const object of empty(self)) {
        await ownership.releaseFromHost(object);
        check();
      }
      await Promise.resolve();
      check();
      cpu.restoreState(state);
      cpu.freeState(state);
      return 0;
    },
  };
  const memory = guestAccess(guest),
    registry = classRegistry(memory, heap),
    ownership = objectOwnership(guest, memory, registry);
  const make = (type: number) => (objects: number[]) => {
    const self = ownership.alloc(type);
    held.set(self, objects);
    return self;
  };
  const list = make(registry.hostClass("List", null, 2 * Uint32Array.BYTES_PER_ELEMENT)),
    box = make(registry.hostClass("Box", null, 2 * Uint32Array.BYTES_PER_ELEMENT)),
    object = make(registry.hostClass("Guest", null, 2 * Uint32Array.BYTES_PER_ELEMENT)),
    broken = make(registry.hostClass("Broken", null, 2 * Uint32Array.BYTES_PER_ELEMENT)),
    rejecting = make(registry.hostClass("Rejecting", null, 2 * Uint32Array.BYTES_PER_ELEMENT));
  registry.method("List", false, "dealloc", async (self) => {
    for (const each of empty(self)) await ownership.releaseFromHost(each);
  });
  registry.method("Box", false, "dealloc", (self) => {
    const token = ownership.poolPush();
    for (const each of empty(self)) ownership.autorelease(each);
    return ownership.poolDrain(token);
  });
  registry.method("Guest", false, "dealloc", Dealloc);
  registry.method("Broken", false, "dealloc", (self) => {
    empty(self);
    throw new Error("Broken dealloc");
  });
  registry.method("Rejecting", false, "dealloc", async (self) => {
    empty(self);
    await Promise.reject(new Error("Broken dealloc"));
  });
  const nest = (depth: number, objects: number[], wrap: (objects: number[]) => number) => {
    let inner = objects;
    for (let level = 0; level < depth; level++) inner = [wrap(inner)];
    return inner;
  };
  return { cpu, ownership, moved, drained, list, box, object, broken, rejecting, nest };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const Shapes: Readonly<Record<string, (parts: Setup) => number[]>> = {
  "two guest objects": ({ object }) => [object([]), object([])],
  "guest objects that hold lists of guest objects": ({ object, list }) => [
    object([list([object([])])]),
    object([list([object([])])]),
  ],
  "guest objects beside host objects that hold some": ({ object, list, box }) => [
    box([object([]), object([])]),
    list([object([]), box([object([])])]),
    object([box([object([])])]),
    box([box([list([object([]), object([])])])]),
  ],
};

for (const [name, shape] of Object.entries(Shapes))
  for (const kind of ["list", "box"] as const)
    test(`deallocs in guest code run one at a time at every depth: ${name} in a ${kind}`, async () => {
      for (const depth of Depths) {
        const parts = await setup(),
          { cpu, ownership, moved, drained, nest } = parts;
        for (const self of nest(depth, shape(parts), parts[kind]))
          await ownership.releaseFromHost(self);
        expect(moved, `depth ${depth}`).toEqual([]);
        expect([...drained]).toEqual([undefined]);
        expect(cpu.getReg(Sp)).toBe(StackTop);
        expect(ownership.owned.size).toBe(0);
      }
    });

for (const kind of ["broken", "rejecting"] as const)
  test(`a ${kind} dealloc leaves what waits behind it to the next release`, async () => {
    for (const depth of Depths.slice(STACK_LEVELS)) {
      const { ownership, box, object, nest, ...parts } = await setup(),
        chains = [object([]), parts[kind]([]), object([])].map(
          (last) => nest(depth, [last], box)[0] ?? 0,
        ),
        self = box(chains);
      const release = async () => await ownership.releaseFromHost(self);
      await expect(release()).rejects.toThrow("Broken dealloc");
      await ownership.releaseFromHost(object([]));
      expect(ownership.owned.size, `depth ${depth}`).toBe(0);
    }
  });
