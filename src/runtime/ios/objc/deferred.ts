import type { FoundationHost, GuestArguments, HostMethod, StructureMethod } from "./host";
import type { MethodImplementation, StructureRegistrar } from "./registrars";

/** More argument words than any deferred function or method takes. */
const CALL_WORDS = 26;

/** The arguments of a call that has to wait, during which other threads use the registers. */
export function savedArguments(args: GuestArguments, count = CALL_WORDS): GuestArguments {
  const words: number[] = [];
  try {
    while (words.length < count) words.push(args(words.length));
  } catch {
    // The stack of a thread can end before the words that the call does not have.
  }
  return (index) => words[index] ?? args(index);
}

/** Loads something once. The next use tries a failed download again. */
export class Deferred<T> {
  #value: T | undefined;
  #loading: Promise<T> | undefined;
  constructor(private readonly load: () => Promise<T>) {}
  peek(): T | undefined {
    return this.#value;
  }
  get(): Promise<T> {
    this.#loading ??= this.load().then(
      (value) => (this.#value = value),
      (error: unknown) => {
        this.#loading = undefined;
        throw error;
      },
    );
    return this.#loading;
  }
}

type DeferredFunction<R> = (args: GuestArguments) => R | Promise<R>;

/** Functions by `names`, whose code is downloaded when the app first calls one of them. */
export function deferredFunctions<R>(
  names: readonly string[],
  load: () => Promise<Readonly<Record<string, DeferredFunction<R>>>>,
): Record<string, DeferredFunction<R>> {
  const functions = new Deferred(load);
  const find = (table: Readonly<Record<string, DeferredFunction<R>>>, name: string) => {
    const found = table[name];
    if (!found) throw new Error(`${name} is listed but not implemented.`);
    return found;
  };
  const call =
    (name: string): DeferredFunction<R> =>
    (args) => {
      const ready = functions.peek();
      if (ready) return find(ready, name)(args);
      const saved = savedArguments(args);
      return functions.get().then((table) => find(table, name)(saved));
    };
  return Object.fromEntries(names.map((name) => [name, call(name)]));
}

/** What a class whose code loads later responds to; selectors are separated by spaces. */
export interface DeferredClass {
  /** Absent for methods added to a class that exists. */
  readonly parent?: string;
  readonly class?: string;
  readonly instance?: string;
  /** Instance methods that return a structure. */
  readonly structures?: string;
}
export type DeferredClasses = Readonly<Record<string, DeferredClass>>;
/** What the code of deferred classes registers its methods with. */
export interface MethodSink {
  readonly method: FoundationHost["method"];
  readonly structure: StructureRegistrar;
}
export type InstallMethods = (sink: MethodSink) => void;

const isStructure = (value: MethodImplementation): value is StructureMethod => "stret" in value;
const words = (list = ""): string[] => list.split(" ").filter(Boolean);
export const methodKey = (name: string, classMethod: boolean, selector: string): string =>
  `${classMethod ? "+" : "-"}[${name} ${selector}]`;

/** Registers classes whose methods are downloaded when the app first calls one of them. */
export function deferClasses(
  host: Pick<FoundationHost, "hostClass" | "method"> & Pick<MethodSink, "structure">,
  classes: DeferredClasses,
  load: () => Promise<InstallMethods>,
): void {
  const loaded = new Deferred(async () => {
    const install = await load(),
      methods = new Map<string, MethodImplementation>();
    const add: MethodSink["method"] & MethodSink["structure"] = (name, meta, selector, run) =>
      void methods.set(methodKey(name, meta, selector), run);
    install({ method: add, structure: add });
    return methods;
  });
  const find = (methods: ReadonlyMap<string, MethodImplementation>, key: string) => {
    const found = methods.get(key);
    if (!found) throw new Error(`${key} is listed but not implemented.`);
    return found;
  };
  // The registered methods stay, as the app may have put its own in their place or swapped them.
  const method = (key: string): HostMethod => {
    const run = (methods: ReadonlyMap<string, MethodImplementation>): HostMethod => {
      const found = find(methods, key);
      if (isStructure(found)) throw new Error(`${key} returns a structure.`);
      return found;
    };
    return (self, args) => {
      const ready = loaded.peek();
      if (ready) return run(ready)(self, args);
      const saved = savedArguments(args);
      return loaded.get().then((methods) => run(methods)(self, saved));
    };
  };
  const structure = (key: string): StructureMethod => {
    const run = (methods: ReadonlyMap<string, MethodImplementation>): StructureMethod => {
      const found = find(methods, key);
      if (!isStructure(found)) throw new Error(`${key} returns no structure.`);
      return found;
    };
    return Object.assign(
      (self: number, args: GuestArguments, destination: number) => {
        const ready = loaded.peek();
        if (ready) return run(ready)(self, args, destination);
        const saved = savedArguments(args);
        return loaded.get().then((methods) => run(methods)(self, saved, destination));
      },
      { stret: true as const },
    );
  };
  for (const [name, entry] of Object.entries(classes)) {
    if (entry.parent) host.hostClass(name, entry.parent);
    for (const selector of words(entry.class))
      host.method(name, true, selector, method(methodKey(name, true, selector)));
    for (const selector of words(entry.instance))
      host.method(name, false, selector, method(methodKey(name, false, selector)));
    for (const selector of words(entry.structures))
      host.structure(name, false, selector, structure(methodKey(name, false, selector)));
  }
}

/** Every method a table lists, to compare with what the loaded code registers. */
export function listedMethods(classes: DeferredClasses): string[] {
  return Object.entries(classes).flatMap(([name, entry]) => [
    ...words(entry.class).map((selector) => methodKey(name, true, selector)),
    ...words(entry.instance).map((selector) => methodKey(name, false, selector)),
    ...words(entry.structures).map((selector) => methodKey(name, false, selector)),
  ]);
}
/** The methods that `install` registers. */
export function installedMethods(install: InstallMethods): string[] {
  const keys = new Set<string>();
  const add = (name: string, classMethod: boolean, selector: string) =>
    void keys.add(methodKey(name, classMethod, selector));
  install({ method: add, structure: add });
  return [...keys];
}
