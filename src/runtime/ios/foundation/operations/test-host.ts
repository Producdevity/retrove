import { vi } from "vite-plus/test";
import type { HostMethod, HostResult, GuestArguments } from "../../objc/host";
import { installOperations } from "./bindings";
import type { OperationHost } from "./host";
interface Job {
  task(): Promise<void>;
  exited(): Promise<void>;
}
/** Operations over a host whose workers run when the test says so. */
export function fixture() {
  let next = 100;
  const classes = new Map<string, number>(),
    parents = new Map<number, string>(),
    names = new Map<number, string>();
  const instances = new Map<number, number>(),
    methods = new Map<string, HostMethod>(),
    arrays = new Map<number, number[]>();
  const jobs: Job[] = [],
    types = new Map<string, string>(),
    destroyed = new Set<number>();
  const waits = new Map<
    string,
    (self: number, args: GuestArguments) => Promise<{ wait(): number | undefined }>
  >();
  const retain = vi.fn((value: number) => value);
  const during = new Map<number, () => Promise<void>>();
  const called: number[] = [],
    copied = new Set<number>(),
    running = { thread: 1 };
  const release = vi.fn((_value: number) => Promise.resolve());
  const host: OperationHost = {
    hostClass(name, parent) {
      const id = next++;
      classes.set(name, id);
      names.set(id, name);
      parents.set(id, parent);
      return id;
    },
    method(name, meta, selector, method) {
      methods.set(`${name}:${meta}:${selector}`, method);
    },
    alloc(cls) {
      const id = next++;
      instances.set(id, cls);
      return id;
    },
    destroy(pointer) {
      destroyed.add(pointer);
    },
    retain,
    release,
    invocationResult: () => Promise.resolve(undefined),
    autorelease: (value) => value,
    text: (value) => String(value),
    string: (value) => Number(value),
    write: () => {},
    selector: (value) => String(value),
    raise: (name, reason) => Promise.reject(new Error(`${name}: ${reason}`)),
    blocks: {
      copy: async (block) => {
        copied.add(block);
        return block;
      },
      release: async (block) => {
        copied.delete(block);
      },
      call: async (block) => {
        called.push(block);
        await during.get(block)?.();
      },
    },
    returnType: (target, name) => types.get(`${target}:${name}`) ?? "@",
    array(values) {
      const id = next++;
      arrays.set(id, values);
      return id;
    },
    items: (pointer) => arrays.get(pointer) ?? [],
    isKind(self, name) {
      for (let cls = instances.get(self); cls; cls = classes.get(parents.get(cls) ?? ""))
        if (names.get(cls) === name) return true;
      return false;
    },
    async send(self, selector, args = []): Promise<HostResult> {
      const meta = !instances.has(self);
      for (
        let cls = instances.get(self) ?? self;
        cls;
        cls = classes.get(parents.get(cls) ?? "") ?? 0
      ) {
        const method = methods.get(`${names.get(cls)}:${meta}:${selector}`);
        if (method) return method(self, (index) => args[index] ?? 0);
      }
      throw new Error(`Missing ${self} ${selector}`);
    },
    currentThread: () => running.thread,
    worker(_operation, task, exited) {
      jobs.push({ task, exited });
    },
    waitMethod(cls, selector, method) {
      waits.set(`${cls}:${selector}`, method);
    },
  };
  host.hostClass("NSObject", "");
  const operations = installOperations(host);
  const make = (name: string) => {
    const cls = classes.get(name);
    if (!cls) throw new Error("Unknown class");
    return host.alloc(cls);
  };
  const flush = async () => {
    while (jobs.length) {
      const job = jobs.shift();
      if (job) {
        await job.task();
        await job.exited();
      }
    }
  };
  return {
    host,
    operations,
    make,
    classes,
    jobs,
    flush,
    types,
    destroyed,
    running,
    waits,
    retain,
    release,
    called,
    copied,
    during,
    /** How many of the references that were taken to an object are still there. */
    held: (object: number) =>
      retain.mock.calls.filter(([value]) => value === object).length -
      release.mock.calls.filter(([value]) => value === object).length,
  };
}
