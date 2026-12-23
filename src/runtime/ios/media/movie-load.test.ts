import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { floatFromBits } from "../abi/scalars";
import { FakeVideo } from "../avfoundation/fake-video";
import { movieFile } from "../avfoundation/mp4-fixture";
import { moviePlayers } from "./movie";
import { preparedVideos } from "./prepared-videos";
import type { MovieMethod, MovieStructure } from "./movie-state";

const PLAYER = 1;
const URL_POINTER = 2;
const DESTINATION = 0x100;
const asHost = (_value: object): _value is HTMLElement => true;

/** Reports an element of 1479 by 720 pixels, as the browser does once it is on the page. */
class Observer {
  constructor(private readonly callback: (entries: readonly object[]) => void) {}
  observe(): void {
    this.callback([{ borderBoxSize: [{ inlineSize: 1479, blockSize: 720 }] }]);
  }
}
beforeEach(() => {
  vi.stubGlobal("Element", FakeVideo);
  vi.stubGlobal("ResizeObserver", Observer);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** A movie player on a page whose browser shows `shown` columns of a movie of `file` columns. */
async function player(file: number, shown: number, { tapped = false, missing = false } = {}) {
  const video = Object.assign(new FakeVideo({ width: shown, height: 720, seconds: 5 }), {
    dataset: {},
    remove: () => undefined,
  });
  const page = new EventTarget();
  let created = 0;
  const createElement = () => {
    created++;
    return video;
  };
  const mediaHost = {
    append: () => undefined,
    ownerDocument: Object.assign(page, { hidden: false, createElement }),
  };
  if (!asHost(mediaHost)) throw new Error("No media host");
  const methods = new Map<string, MovieMethod | MovieStructure>();
  const memory = new Map<number, number>();
  const players = moviePlayers({
    hostClass: () => undefined,
    later: () => undefined,
    method: (_class, _meta, selector, implementation) => methods.set(selector, implementation),
    names: new Map([["UIView", "UIView"]]),
    alloc: () => PLAYER,
    destroy: () => undefined,
    retain: (pointer) => pointer,
    release: () => undefined,
    string: (value) => value,
    text: (value) => String(value),
    send: async (_self, selector) => (selector === "path" ? "/intro.m4v" : 0),
    write: (address, value) => memory.set(address, value),
    ipa: {
      entries: new Map(missing ? [] : [["intro.m4v", {}]]),
      assetBlob: async () => new Blob([movieFile(false, [file, 720])]),
      stream: () => Promise.reject(new Error("unused")),
    },
    mediaHost,
    diagnostic: () => undefined,
  });
  const call = async (selector: string, ...args: number[]) =>
    methods.get(selector)?.(PLAYER, (index) => args[index] ?? 0, DESTINATION);
  const size = async () => {
    await call("naturalSize");
    return [0, 4].map((at) => floatFromBits(memory.get(DESTINATION + at) ?? 0));
  };
  preparedVideos(mediaHost.ownerDocument);
  if (tapped) page.dispatchEvent(new Event("pointerup"));
  const before = created;
  await call("initWithContentURL:", URL_POINTER);
  if (!missing) await expect.poll(() => video.videoWidth).toBe(shown);
  return { video, call, size, players, createdForMovie: created - before };
}

test("a movie player cuts the padding its file does not count, in every scaling mode", async () => {
  const { video, call, size, players } = await player(1279, 1280);
  expect(await size()).toEqual([1279, 720]);
  const modes = [
    ["none", "0px 100px"],
    ["contain", "0px 100px"],
    ["cover", "0px 0px"],
    ["fill", "0px 0px"],
  ];
  for (const [mode, [fit, bars]] of modes.entries()) {
    await call("setScalingMode:", mode);
    const { objectFit, objectViewBox, padding } = video.style;
    expect([objectFit, objectViewBox, padding]).toEqual([fit, "inset(0px 2px 0px 0px)", bars]);
  }
  players.close();
  expect(await size()).toEqual([0, 0]);
});

test("a movie that starts after a tap uses an element prepared during it", async () => {
  expect((await player(1280, 1280, { tapped: false })).createdForMovie).toBe(1);
  expect((await player(1280, 1280, { tapped: true })).createdForMovie).toBe(0);
});

test("a movie of the browser's size is shown whole", async () => {
  const { video, size } = await player(1280, 1280);
  expect(await size()).toEqual([1280, 720]);
  expect(video.style.objectViewBox).toBe("");
});

test("a movie that the app lacks leaves no video behind", async () => {
  const { players, call } = await player(1280, 1280, { missing: true }),
    view = await call("view");
  expect(await call("playbackState")).toBe(0);
  expect(players.videoForView(view)).toBeFalsy();
});
