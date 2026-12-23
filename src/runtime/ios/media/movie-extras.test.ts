import { expect, test } from "vite-plus/test";
import { doubleBits, floatFromBits } from "../abi/scalars";
import type { GuestArguments, HostResult } from "../objc/host";
import { installMovieExtras, mediaTypes, passedEnd, playable } from "./movie-extras";
import { newPlayer, NO_END_TIME } from "./movie-state";
import type { MovieContext, MovieHost, MovieMethod, MovieStructure } from "./movie-state";

const VIEW = 7;
const BACKGROUND = 9;
const DESTINATION = 0x100;
const LOW_WORD = 0xffff_ffffn;
const HIGH_SHIFT = 32n;

function fixture() {
  const memory = new Map<number, number>();
  const sent: unknown[][] = [];
  const host: MovieHost = {
    hostClass: () => undefined,
    later: () => undefined,
    method: () => undefined,
    names: new Map([["UIView", "UIView"]]),
    alloc: () => VIEW,
    destroy: () => undefined,
    retain: (pointer) => pointer,
    release: () => undefined,
    string: (value) => value,
    text: (pointer) => String(pointer),
    send: (self, selector, args = []) => {
      sent.push([self, selector, ...args]);
      return Promise.resolve(selector === "new" ? BACKGROUND : 0);
    },
    write: (address, value) => memory.set(address, value),
    ipa: { stream: () => Promise.reject(Error("unused")) },
    mediaHost: undefined,
    diagnostic: () => undefined,
  };
  const player = newPlayer(host);
  const context: MovieContext = {
    host,
    players: new Map([[1, player]]),
    state: () => player,
    setResume: () => undefined,
  };
  const methods = new Map<string, MovieMethod>(),
    structures = new Map<string, MovieStructure>();
  installMovieExtras(
    context,
    (selector, implementation) => methods.set(selector, implementation),
    (selector, implementation) => structures.set(selector, implementation),
  );
  const call = (selector: string, ...words: number[]): Promise<HostResult> | HostResult => {
    const implementation = methods.get(selector);
    if (!implementation) throw Error(`Missing ${selector}`);
    const args: GuestArguments = (index) => words[index] ?? 0;
    return implementation(1, args);
  };
  return { player, memory, sent, structures, call };
}
const doubleWords = (value: number) => {
  const bits = doubleBits(value);
  return [Number(bits & LOW_WORD), Number(bits >> HIGH_SHIFT)];
};

test("readings come from the video element, and nothing is reported before it loads", () => {
  const video = { videoWidth: 640, readyState: 4, buffered: { length: 1, end: () => 12.5 } };
  expect(playable(video)).toBe(12.5);
  expect(mediaTypes(video)).toBe(3);
  expect(mediaTypes({ ...video, videoWidth: 0 })).toBe(2);
  expect(playable(null)).toBe(0);
  expect(mediaTypes(null)).toBe(0);
  const { memory, structures } = fixture();
  structures.get("naturalSize")?.(1, () => 0, DESTINATION);
  expect(floatFromBits(memory.get(DESTINATION) ?? 1)).toBe(0);
});

test("end playback time stops a movie, or rewinds it when repeating", async () => {
  const { player, call } = fixture();
  const state = { ...player, playback: null, endTime: NO_END_TIME };
  const video = { currentTime: 4 };
  expect(passedEnd(state, video)).toBe(false);
  await call("setEndPlaybackTime:", ...doubleWords(3));
  expect(player.endTime).toBe(3);
  state.endTime = player.endTime;
  expect(passedEnd({ ...state, playback: null }, video)).toBe(true);
  expect(passedEnd({ ...state, repeat: 1, initialTime: 1 }, video)).toBe(false);
  expect(video.currentTime).toBe(1);
  await call("setEndPlaybackTime:", ...doubleWords(NO_END_TIME));
  expect(player.endTime).toBe(NO_END_TIME);
});

test("the background view is created once behind the movie and AirPlay stays inactive", async () => {
  const { sent, call } = fixture();
  expect(await call("backgroundView")).toBe(BACKGROUND);
  expect(await call("backgroundView")).toBe(BACKGROUND);
  expect(sent.filter(([, selector]) => selector === "insertSubview:atIndex:")).toEqual([
    [VIEW, "insertSubview:atIndex:", BACKGROUND, 0],
  ]);
  expect(await call("allowsAirPlay")).toBe(1);
  await call("setAllowsAirPlay:", 0);
  expect(await call("allowsAirPlay")).toBe(0);
  expect(await call("isAirPlayVideoActive")).toBe(0);
});
