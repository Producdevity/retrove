import { mediaFixture, type MediaFixture } from "../../../../../tests/objc/media-fixture.mjs";
import type { GuestArguments } from "../../objc/host";
import type { MediaHost } from "../objects/media-host";

type Finish = Parameters<typeof mediaFixture>[0];

/** A guest runtime whose host gates are guest functions that tests and the runtime can call. */
export async function guestMedia(t: Finish, options: object = {}): Promise<MediaFixture> {
  const made: { fixture?: MediaFixture } = {};
  const hostGate = (_info: object, handler: (a: GuestArguments) => unknown): number => {
    if (!made.fixture) throw new Error("The fixture is not ready.");
    return made.fixture.callback(async (...args) =>
      Number((await handler((index) => args[index] ?? 0)) ?? 0),
    );
  };
  made.fixture = await mediaFixture(t, { hostGate, ...options });
  return made.fixture;
}

const VALID = 1;
const TIME_WORDS = 6;
const WORD_BYTES = 4;
/** The words of a CMTime. */
export const time = (value: number, scale: number): number[] => [
  value,
  value < 0 ? -1 : 0,
  scale,
  VALID,
  0,
  0,
];
/** The seconds of a CMTime in guest memory, undefined for an invalid one. */
export function secondsAt(x: MediaFixture, address: number): number | undefined {
  const [low = 0, high = 0, scale = 0, flags = 0] = x.readWords(address, TIME_WORDS);
  const value = Number((BigInt(high | 0) << BigInt(WORD_BYTES * 8)) | BigInt(low >>> 0));
  return flags === VALID || flags & VALID ? value / scale : undefined;
}
/** Calls a function that returns a CMTime. */
export async function timeOf(
  x: MediaFixture,
  name: string,
  ...args: number[]
): Promise<number | undefined> {
  const out = x.heap.zero(TIME_WORDS * WORD_BYTES);
  await x.f(name, out, ...args);
  return secondsAt(x, out);
}
/** The words of a double. */
export const double = (value: number): number[] => [
  ...new Uint32Array(Float64Array.of(value).buffer),
];
export const code = (text: string): number =>
  text.split("").reduce((value, letter) => ((value << 8) | letter.charCodeAt(0)) >>> 0, 0);

/** A host that does nothing, for looking at what registers with it. */
export function inertHost(): MediaHost {
  const zero = () => 0,
    nothing = () => undefined,
    later = () => Promise.resolve(0),
    done = () => Promise.resolve();
  return {
    cpu: { read: () => new Uint8Array(), write: nothing },
    onThreadExit: nothing,
    threadId: () => 1,
    hostClass: zero,
    method: nothing,
    alloc: zero,
    destroy: nothing,
    retain: zero,
    release: done,
    autorelease: zero,
    text: () => "",
    warn: nothing,
    utf8: zero,
    write: nothing,
    read: zero,
    zero,
    names: new Map(),
    send: later,
    callGuest: later,
    hostGate: zero,
    makeString: zero,
    makeUTF16: zero,
    foundation: {
      described: () => "",
      number: zero,
      unbox: nothing,
      plist: nothing,
      property: zero,
      get: zero,
      associated: done,
      entries: () => [],
      formatted: () => "",
      singleton: zero,
    },
    items: () => [],
    getRunLoop: zero,
    blocks: () => ({ copy: later, release: done }),
    sourceTimers: nothing,
    heap: { alloc: zero, free: nothing, size: nothing },
    isKind: () => false,
    array: zero,
    retainCount: nothing,
    linkedText: { set: nothing, follow: nothing },
    symbol: later,
    retainQueue: nothing,
    quartzTypeId: nothing,
    graphics: later,
    pairs: () => [],
    defaultAllocator: zero,
    allocate: later,
    deallocate: done,
    createAllocator: zero,
  };
}

/** An NSDictionary from objects by key text. */
export async function dictionary(
  x: MediaFixture,
  entries: Readonly<Record<string, number>>,
): Promise<number> {
  const result = await x.send(x.cls("NSMutableDictionary"), "dictionary");
  for (const [key, value] of Object.entries(entries))
    await x.send(result, "setObject:forKey:", value, await x.str(key));
  return result;
}
/** The text of a string constant that the runtime exports. */
export const constantText = (x: MediaFixture, name: string): Promise<string> =>
  x.text(x.constant(name));
