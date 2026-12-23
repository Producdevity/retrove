import { WORD_BYTES } from "../abi/scalars";
import type { HostMethod, HostResult, StructureMethod } from "../objc/host";
import { ResumeRequests } from "../media/resume-requests";
import type { AssetLocation } from "./asset-source";
import { FakeVideo } from "./fake-video";
import type { FakeMedia } from "./fake-video";
import { installAvFoundation } from "./install";
import { movieFile } from "./mp4-fixture";
import { secondsTime, timeWords } from "./time";

const SCRATCH = 0x9000;
const FIRST_OBJECT = 0x1000;
const OBJECT_STRIDE = 0x100;
const COPY_OFFSET = 0x10000;
const CENTER = 0x77;
const BUNDLE_MOVIE = "Payload/Game.app/intro.mov";

export interface Posted {
  readonly name: string;
  readonly object: number;
  readonly info: { readonly key: string; readonly value: number } | undefined;
}

export type Implementation = HostMethod | StructureMethod;

/** The runtime pieces AVFoundation uses, recording what it does so tests can look. */
export function setup(media: FakeMedia = { width: 640, height: 360, seconds: 10 }) {
  const methods = new Map<string, Implementation>();
  const parents = new Map<string, string>();
  const classes = new Map<string, number>();
  const classNames = new Map<number, string>();
  const instances = new Map<number, string>();
  const strings = new Map<string, number>();
  const texts = new Map<number, string>();
  const arrays = new Map<number, readonly number[]>();
  const dictionaries = new Map<number, { key: string; value: number }>();
  const values = new Map<number, readonly number[]>();
  const errors = new Map<number, { code: number; domain: string }>();
  const locations = new Map<number, AssetLocation>();
  const memory = new Map<number, number>();
  const tasks: (() => Promise<void>)[] = [];
  const videos: FakeVideo[] = [];
  const events: string[] = [];
  const posted: Posted[] = [];
  const called: { block: number; args: number[] }[] = [];
  const invoked: { queue: number; block: number; args: readonly number[] }[] = [];
  const released: number[] = [];
  const autoreleased: number[] = [];
  const resumed: boolean[] = [];
  const deallocated: [string, number][] = [];
  const bounds = new Map<number, number[]>();
  const files = new Map<string, Uint8Array<ArrayBuffer>>([[BUNDLE_MOVIE, movieFile()]]);
  let next = FIRST_OBJECT;
  const fresh = () => (next += OBJECT_STRIDE);
  const key = (name: string, classMethod: boolean, selector: string) =>
    `${classMethod ? "+" : "-"}[${name} ${selector}]`;
  const classPointer = (name: string) => {
    const known = classes.get(name);
    if (known) return known;
    const pointer = fresh();
    classes.set(name, pointer);
    classNames.set(pointer, name);
    return pointer;
  };
  const lookup = (pointer: number, selector: string): Implementation | undefined => {
    const instance = instances.get(pointer);
    let name = instance ?? classNames.get(pointer);
    while (name) {
      const found = methods.get(key(name, instance === undefined, selector));
      if (found) return found;
      name = parents.get(name);
    }
    return undefined;
  };
  const string = (text: string) => {
    let pointer = strings.get(text);
    if (!pointer) {
      pointer = fresh();
      strings.set(text, pointer);
      texts.set(pointer, text);
    }
    return pointer;
  };
  const make = <T>(table: Map<number, T>, entry: T) => {
    const pointer = fresh();
    table.set(pointer, entry);
    return pointer;
  };
  const run = async (self: number, selector: string, args: number[]): Promise<HostResult> => {
    const implementation = lookup(self, selector);
    if (!implementation) {
      if (selector === "init") return self;
      throw new Error(`No method ${selector} for ${instances.get(self) ?? classNames.get(self)}`);
    }
    if ("stret" in implementation) throw new Error(`${selector} returns a structure`);
    return implementation(self, (index) => args[index] ?? 0);
  };
  const send = async (self: number, selector: string, args: number[] = []): Promise<HostResult> => {
    const name = texts.get(args[0] ?? 0) ?? "";
    switch (selector) {
      case "willChangeValueForKey:":
        events.push(`will ${name} ${self}`);
        return 0;
      case "didChangeValueForKey:":
        events.push(`did ${name} ${self}`);
        return 0;
      case "count":
        return arrays.get(self)?.length ?? 0;
      case "objectAtIndex:":
        return arrays.get(self)?.[args[0] ?? 0] ?? 0;
      case "dictionaryWithObject:forKey:":
        return make(dictionaries, { key: texts.get(args[1] ?? 0) ?? "", value: args[0] ?? 0 });
      case "defaultCenter":
        return CENTER;
      case "valueWithCMTimeRange:":
        return make(values, args);
      case "postNotificationName:object:userInfo:":
        posted.push({ name, object: args[1] ?? 0, info: dictionaries.get(args[2] ?? 0) });
        return 0;
      default:
        return run(self, selector, args);
    }
  };
  const sendStructure = async (self: number, selector: string, args: number[], words: number) => {
    if (selector === "bounds") return bounds.get(self) ?? [];
    if (selector === "CMTimeValue") return values.get(self) ?? [];
    const implementation = lookup(self, selector);
    if (!implementation || !("stret" in implementation))
      throw new Error(`No structure ${selector}`);
    await implementation(self, (index) => args[index] ?? 0, SCRATCH);
    return Array.from({ length: words }, (_, at) => memory.get(SCRATCH + at * WORD_BYTES) ?? 0);
  };
  const archive = {
    entries: new Map<string, unknown>(),
    has: (path: string) => files.has(path),
    assetBlob: async (path: string) => new Blob([files.get(path) ?? new Uint8Array()]),
    stream: async (path: string) => new Blob([files.get(path) ?? new Uint8Array()]).stream(),
  };
  const resume = new ResumeRequests((needed) => void resumed.push(needed));
  const createVideo = () => {
    const video = new FakeVideo(media);
    videos.push(video);
    return video.node();
  };
  const avfoundation = installAvFoundation({
    hostClass: (name, parent) => {
      parents.set(name, parent);
      return classPointer(name);
    },
    method: (name, classMethod, selector, implementation) =>
      void methods.set(key(name, classMethod, selector), implementation),
    structure: (name, classMethod, selector, implementation) =>
      void methods.set(key(name, classMethod, selector), implementation),
    alloc: (klass) => {
      const pointer = fresh();
      instances.set(pointer, classNames.get(klass) ?? "");
      return pointer;
    },
    destroy: () => undefined,
    retain: (pointer) => pointer,
    release: async (pointer) => void released.push(pointer),
    autorelease: (pointer) => (autoreleased.push(pointer), pointer),
    text: (pointer) => texts.get(pointer) ?? "",
    string,
    write: (address, value) => void memory.set(address, value),
    send,
    later: (task) => void tasks.push(task),
    delay: () => () => undefined,
    classNamed: classPointer,
    onBackground: () => undefined,
    onForeground: () => undefined,
    post: async (name, object) => void posted.push({ name, object, info: undefined }),
    error: (code, domain) => make(errors, { code, domain }),
    array: (list) => make(arrays, list),
    callBlock: async (block, args) => void called.push({ block, args }),
    copyBlock: async (block) => block + COPY_OFFSET,
    releaseBlock: async () => undefined,
    deallocAs: async (name, self) => void deallocated.push([name, self]),
    archive,
    readFile: async (path) => files.get(path),
    createVideo,
    createSilentVideo: createVideo,
    resume,
    constant: string,
    locate: async (url) => {
      const location = locations.get(url);
      if (!location) throw new Error("Unknown URL");
      return location;
    },
    enqueue: async (queue, block, args) => void invoked.push({ queue, block, args }),
    sendStructure,
    retainQueue: () => undefined,
    releaseQueue: async () => undefined,
    files: {
      exists: async () => false,
      write: async () => undefined,
      remove: async () => undefined,
    },
    media: () => {
      throw new Error("The tests of playback have no CoreMedia objects");
    },
    background: async (block, args) => void called.push({ block, args: [...args] }),
    createImage: () => 0,
    color: () => undefined,
    note: () => undefined,
  });
  const settle = async () => {
    for (let round = 0; round < 8; round++) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      while (tasks.length) await tasks.shift()?.();
    }
  };
  const call = (self: number, selector: string, ...args: number[]) => run(self, selector, args);
  const callClass = (name: string, selector: string, ...args: number[]) =>
    run(classPointer(name), selector, args);
  const read = async (self: number, selector: string, words: number, ...args: number[]) =>
    sendStructure(self, selector, args, words);
  const url = (location: AssetLocation) => make(locations, location);
  return {
    avfoundation,
    call,
    callClass,
    read,
    settle,
    url,
    files,
    videos,
    events,
    posted,
    called,
    invoked,
    released,
    autoreleased,
    resumed,
    deallocated,
    bounds,
    errors,
    arrays,
    values,
    memory,
    string,
    text: (pointer: number) => texts.get(pointer) ?? "",
    bundleURL: () => url({ kind: "bundle", path: BUNDLE_MOVIE }),
    object: (className: string) => {
      const pointer = fresh();
      instances.set(pointer, className);
      return pointer;
    },
    time: (seconds: number) => timeWords(secondsTime(seconds)),
    array: (list: readonly number[]) => make(arrays, list),
    timeValue: (seconds: number) => make(values, timeWords(secondsTime(seconds))),
  };
}
export type Harness = ReturnType<typeof setup>;
