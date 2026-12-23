import { Argument, type FoundationHost, type HostResult } from "../objc/host";

const ENUMERATOR_CLASS = "NSEnumerator";
const DIRECTORY_ENUMERATOR_CLASS = "NSDirectoryEnumerator";
const MANAGER_CLASS = "NSFileManager";
const StateField = { Position: 0, Items: 4, Mutations: 8 } as const;

export interface DirectoryEntry {
  readonly name: string;
  readonly directory: boolean;
}
export interface DirectoryEnumeratorHost extends FoundationHost {
  classNamed(name: string): number;
  send(self: number, selector: string, arguments_?: number[]): Promise<HostResult>;
  /** Entries of a directory other than "." and "..", or undefined when it cannot be opened. */
  list(path: string): Promise<readonly DirectoryEntry[] | undefined>;
}

/** NSDirectoryEnumerationOptions. */
const Enumeration = { SkipsSubdirectoryDescendants: 1, SkipsHiddenFiles: 4 } as const;
const HIDDEN_PREFIX = ".";
const FILE_URL_CLASS = "NSURL";

interface Walk {
  readonly root: string;
  /** Yield file URLs instead of relative paths. */
  readonly urls: boolean;
  readonly options: number;
  /** Relative paths still to visit, deepest directory first. */
  readonly pending: DirectoryEntry[][];
  /** The directory most recently returned, until its contents are queued. */
  descend: string | undefined;
  /** The path most recently returned. */
  last: string | undefined;
}

function visible(entries: readonly DirectoryEntry[], options: number): DirectoryEntry[] {
  return options & Enumeration.SkipsHiddenFiles
    ? entries.filter((entry) => !entry.name.startsWith(HIDDEN_PREFIX))
    : [...entries];
}

function joined(parent: string, name: string): string {
  return parent ? parent + "/" + name : name;
}

/** NSDirectoryEnumerator: a depth-first, pre-order walk yielding paths relative to its root. */
export function installDirectoryEnumerator(host: DirectoryEnumeratorHost): void {
  host.hostClass(DIRECTORY_ENUMERATOR_CLASS, ENUMERATOR_CLASS);
  const walks = new Map<number, Walk>();
  const relative = (entries: readonly DirectoryEntry[], parent: string) =>
    entries.map((entry) => ({ ...entry, name: joined(parent, entry.name) })).reverse();
  const start = async (path: number, urls: boolean, options: number): Promise<number> => {
    const root = path ? host.text(path) : "";
    const entries = root ? await host.list(root) : undefined;
    if (!entries) return 0;
    const self = host.alloc(host.classNamed(DIRECTORY_ENUMERATOR_CLASS));
    walks.set(self, {
      root,
      urls,
      options,
      pending: [relative(visible(entries, options), "")],
      descend: undefined,
      last: undefined,
    });
    return host.autorelease(self);
  };
  host.method(MANAGER_CLASS, false, "enumeratorAtPath:", (_, args) =>
    start(args(Argument.First), false, 0),
  );
  host.method(
    MANAGER_CLASS,
    false,
    "enumeratorAtURL:includingPropertiesForKeys:options:errorHandler:",
    async (_, args) => {
      const url = args(Argument.First);
      if (!url || !(await host.send(url, "isFileURL"))) return 0;
      const path = await host.send(url, "path");
      return typeof path === "number" ? start(path, true, args(Argument.Third)) : 0;
    },
  );
  host.method(DIRECTORY_ENUMERATOR_CLASS, false, "nextObject", async (self) => {
    const walk = walks.get(self);
    if (!walk) return 0;
    if (walk.descend !== undefined) {
      const children = await host.list(joined(walk.root, walk.descend));
      if (children?.length)
        walk.pending.push(relative(visible(children, walk.options), walk.descend));
      walk.descend = undefined;
    }
    for (let level = walk.pending.at(-1); level; level = walk.pending.at(-1)) {
      const entry = level.pop();
      if (!entry) {
        walk.pending.pop();
        continue;
      }
      if (entry.directory && !(walk.options & Enumeration.SkipsSubdirectoryDescendants))
        walk.descend = entry.name;
      walk.last = entry.name;
      if (!walk.urls) return host.autorelease(host.string(entry.name));
      return host.send(host.classNamed(FILE_URL_CLASS), "fileURLWithPath:isDirectory:", [
        host.string(joined(walk.root, entry.name)),
        Number(entry.directory),
      ]);
    }
    return 0;
  });
  installEntryDetails(host, walks);
  host.method(DIRECTORY_ENUMERATOR_CLASS, false, "dealloc", (self) => {
    walks.delete(self);
    host.destroy(self);
  });
  installEnumeratorFastEnumeration(host);
}

/** What the enumerator says about the entry it returned last, and about its root. */
function installEntryDetails(
  host: DirectoryEnumeratorHost,
  walks: ReadonlyMap<number, Walk>,
): void {
  const method = (selector: string, body: (walk: Walk) => HostResult | Promise<HostResult>) =>
    host.method(DIRECTORY_ENUMERATOR_CLASS, false, selector, (self) => {
      const walk = walks.get(self);
      return walk ? body(walk) : 0;
    });
  const attributes = async (path: string): Promise<HostResult> => {
    const manager = await host.send(host.classNamed(MANAGER_CLASS), "defaultManager");
    const args = [host.string(path), 0];
    return host.send(Number(manager), "attributesOfItemAtPath:error:", args);
  };
  for (const selector of ["skipDescendents", "skipDescendants"])
    method(selector, (walk) => {
      walk.descend = undefined;
    });
  method("level", ({ last }) => last?.split("/").length ?? 0);
  method("directoryAttributes", ({ root }) => attributes(root));
  method("fileAttributes", ({ root, last }) =>
    last === undefined ? 0 : attributes(joined(root, last)),
  );
}

/** NSEnumerator's fast enumeration hands out one nextObject result per call. */
function installEnumeratorFastEnumeration(host: DirectoryEnumeratorHost): void {
  host.method(
    ENUMERATOR_CLASS,
    false,
    "countByEnumeratingWithState:objects:count:",
    async (self, args) => {
      const state = args(Argument.First),
        buffer = args(Argument.Second);
      if (!args(Argument.Third)) return 0;
      const next = await host.send(self, "nextObject");
      if (typeof next !== "number" || !next) return 0;
      host.write(buffer, next);
      host.write(state + StateField.Position, 1);
      host.write(state + StateField.Items, buffer);
      // The enumerator's own isa never changes, so it serves as the mutation word.
      host.write(state + StateField.Mutations, self);
      return 1;
    },
  );
}
