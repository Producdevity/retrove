import { allocatorDenied } from "../core-foundation/allocator";
import { bridge } from "../core-foundation/bridge";
import { ownedErrors } from "../core-foundation/owned-error";
import { WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../core-foundation/types";
import type { ExtrasHost, Functions } from "./extras-host";

const CLASS = "CFURLEnumerator";
const { First, Second, Third } = Argument;
/** CFURLEnumeratorOptions. */
const Option = {
  Recursive: 1,
  SkipInvisibles: 2,
  FileReferences: 4,
  SkipPackages: 8,
  PreOrder: 16,
  PostOrder: 32,
} as const;
/** CFURLEnumeratorResult. */
const Result = { Success: 1, End: 2, Error: 3, PostOrder: 4 } as const;
const Key = {
  Directory: "NSURLIsDirectoryKey",
  Hidden: "NSURLIsHiddenKey",
  Package: "NSURLIsPackageKey",
} as const;

interface Level {
  readonly urls: number[];
  /** The directory these are in, to be given out after them, or 0. */
  readonly after: number;
}
interface Walk {
  readonly options: number;
  /** The directory that is still to be opened, or 0. */
  root: number;
  readonly levels: Level[];
  /** The directory given out last, until its contents are listed. */
  descend: number;
  /** The level the last URL was on. */
  level: number;
  /** Every URL the enumerator made, which last as long as it does. */
  readonly held: number[];
}

/** CFURLEnumerator over the listings of NSFileManager. */
class UrlEnumerators {
  readonly #walks = new Map<number, Walk>();
  readonly #class: number;
  readonly #tools;
  constructor(private readonly host: ExtrasHost) {
    const { cf } = host;
    this.#tools = bridge(cf);
    this.#class = cf.hostClass(CLASS, "NSObject");
    cf.method(CLASS, false, "dealloc", async (self) => {
      const held = this.#walks.get(self)?.held ?? [];
      this.#walks.delete(self);
      for (const url of held) await cf.release(url);
      cf.destroy(self);
    });
  }
  get(self: number): Walk | undefined {
    return this.#walks.get(self);
  }
  #start(options: number, root: number, urls: number[]): number {
    const self = this.host.cf.alloc(this.#class);
    const held = [...urls, ...(root ? [root] : [])].map((url) => this.host.cf.retain(url));
    const levels = root ? [] : [{ urls, after: 0 }];
    this.#walks.set(self, { options, root, levels, descend: 0, level: 0, held });
    return self;
  }
  directory(url: number, options: number): number {
    return url ? this.#start(options, url, []) : 0;
  }
  /** The one volume there is. */
  async volumes(options: number): Promise<number> {
    const { cf } = this.host;
    const path = cf.autorelease(cf.makeString("/"));
    const url = await cf.send(this.#tools.cls("NSURL"), "fileURLWithPath:isDirectory:", [path, 1]);
    return this.#start(options & ~Option.Recursive, 0, [this.#tools.pointer(url)]);
  }
  async #manager(): Promise<number> {
    const manager = this.#tools.cls("NSFileManager");
    return this.#tools.pointer(await this.host.cf.send(manager, "defaultManager"));
  }
  async #is(url: number, key: string): Promise<boolean> {
    const { cf } = this.host,
      output = cf.zero(WORD_BYTES);
    try {
      const name = cf.autorelease(cf.makeString(key));
      const known = await cf.send(url, "getResourceValue:forKey:error:", [output, name, 0]);
      const value = known ? cf.read(output) : 0;
      return value !== 0 && Boolean(await cf.send(value, "boolValue"));
    } finally {
      cf.heap.free(output);
    }
  }
  /** Lists a directory as the next level; false when it cannot be read, with the error written. */
  async #open(walk: Walk, directory: number, after: number, error: number): Promise<boolean> {
    const { cf } = this.host;
    const listed = this.#tools.pointer(
      await cf.send(
        await this.#manager(),
        "contentsOfDirectoryAtURL:includingPropertiesForKeys:options:error:",
        [directory, 0, 0, error],
      ),
    );
    if (!listed) return false;
    const urls: number[] = [];
    for (const url of cf.items(listed)) {
      if (walk.options & Option.SkipInvisibles && (await this.#is(url, Key.Hidden))) continue;
      urls.push(await this.#kept(walk, url));
    }
    walk.levels.push({ urls, after });
    return true;
  }
  /** The URL to give out, which lasts as long as the enumerator. */
  async #kept(walk: Walk, url: number): Promise<number> {
    const reference =
      walk.options & Option.FileReferences
        ? this.#tools.pointer(await this.host.cf.send(url, "fileReferenceURL"))
        : 0;
    const kept = this.host.cf.retain(reference || url);
    walk.held.push(kept);
    return kept;
  }
  async #enters(walk: Walk, url: number): Promise<boolean> {
    if (!(walk.options & Option.Recursive) || !(await this.#is(url, Key.Directory))) return false;
    return !(walk.options & Option.SkipPackages && (await this.#is(url, Key.Package)));
  }
  async next(walk: Walk, output: number, error: number): Promise<number> {
    const give = (url: number, result: number): number => {
      if (output) this.host.cf.write(output, url);
      return result;
    };
    const { root } = walk;
    walk.root = 0;
    if (root && !(await this.#open(walk, root, 0, error))) return give(0, Result.Error);
    for (;;) {
      const { descend } = walk;
      walk.descend = 0;
      const after = walk.options & Option.PostOrder ? descend : 0;
      if (descend && !(await this.#open(walk, descend, after, error))) return give(0, Result.Error);
      const level = walk.levels.at(-1);
      if (!level) return give(0, Result.End);
      const url = level.urls.shift();
      if (url === undefined) {
        walk.levels.pop();
        walk.level = walk.levels.length;
        if (level.after) return give(level.after, Result.PostOrder);
        continue;
      }
      walk.level = walk.levels.length;
      if (await this.#enters(walk, url)) {
        walk.descend = url;
        const order = walk.options & (Option.PreOrder | Option.PostOrder);
        if (order === Option.PostOrder) continue;
      }
      return give(url, Result.Success);
    }
  }
}

export function urlEnumeratorFunctions(host: ExtrasHost): Functions {
  const enumerators = new UrlEnumerators(host),
    { cf } = host;
  const withError = ownedErrors(cf);
  return {
    _CFURLEnumeratorCreateForDirectoryURL: (a) =>
      allocatorDenied(cf, a(First)) ? 0 : enumerators.directory(a(Second), a(Third)),
    _CFURLEnumeratorCreateForMountedVolumes: (a) =>
      allocatorDenied(cf, a(First)) ? 0 : enumerators.volumes(a(Second)),
    _CFURLEnumeratorGetNextURL: (a) => {
      const walk = enumerators.get(a(First)),
        output = a(Second);
      if (!walk) return Result.End;
      return withError(a(Third), (error) => enumerators.next(walk, output, error));
    },
    _CFURLEnumeratorGetDescendentLevel: (a) => enumerators.get(a(First))?.level ?? 0,
    _CFURLEnumeratorSkipDescendents: (a) => {
      const walk = enumerators.get(a(First));
      if (walk) walk.descend = 0;
    },
    // Only volumes report changes, by a volume list that never changes here.
    _CFURLEnumeratorGetSourceDidChange: () => 0,
  };
}
