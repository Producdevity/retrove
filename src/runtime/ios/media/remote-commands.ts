import { doubleBits, floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import type { ServiceHost } from "../services/host";

const COMMAND = "MPRemoteCommand";
const CENTER = "MPRemoteCommandCenter";
const TARGET = "MPRemoteCommandHandlerTarget";
const SKIP = "MPSkipIntervalCommand";
const RATING = "MPRatingCommand";
const RATE = "MPChangePlaybackRateCommand";
const FEEDBACK = "MPFeedbackCommand";
const DEFAULT_MAXIMUM_RATING = 5;

/** The command center's accessors, each with the class of command it returns. */
const COMMANDS: readonly (readonly [string, string])[] = [
  ["pauseCommand", COMMAND],
  ["playCommand", COMMAND],
  ["stopCommand", COMMAND],
  ["togglePlayPauseCommand", COMMAND],
  ["nextTrackCommand", COMMAND],
  ["previousTrackCommand", COMMAND],
  ["seekForwardCommand", COMMAND],
  ["seekBackwardCommand", COMMAND],
  ["skipForwardCommand", SKIP],
  ["skipBackwardCommand", SKIP],
  ["changePlaybackRateCommand", RATE],
  ["changeRepeatModeCommand", COMMAND],
  ["changeShuffleModeCommand", COMMAND],
  ["ratingCommand", RATING],
  ["likeCommand", FEEDBACK],
  ["dislikeCommand", FEEDBACK],
  ["bookmarkCommand", FEEDBACK],
];
/** Events the system creates when a remote control is used; an app never sees one here. */
const EVENTS: readonly (readonly [string, string, readonly string[]])[] = [
  ["MPRemoteCommandEvent", "NSObject", ["command"]],
  ["MPSkipIntervalCommandEvent", "MPRemoteCommandEvent", ["interval"]],
  ["MPSeekCommandEvent", "MPRemoteCommandEvent", ["type"]],
  ["MPRatingCommandEvent", "MPRemoteCommandEvent", ["rating"]],
  ["MPChangePlaybackRateCommandEvent", "MPRemoteCommandEvent", ["playbackRate"]],
  ["MPFeedbackCommandEvent", "MPRemoteCommandEvent", ["isNegative"]],
];
const DOUBLE_EVENT_VALUES = new Set(["interval"]);

interface Registration {
  readonly target: number;
  readonly action: number;
  readonly block: number;
}

/** Remote control commands. No remote control exists here, so handlers never run. */
export function installRemoteCommands(host: ServiceHost): void {
  host.hostClass(TARGET, "NSObject");
  host.hostClass(COMMAND, "NSObject");
  const registrations = new Map<number, Registration[]>();
  const list = (command: number) => {
    let entries = registrations.get(command);
    if (!entries) registrations.set(command, (entries = []));
    return entries;
  };
  const drop = async (entry: Registration) => {
    if (!entry.block) return;
    await host.releaseBlock(entry.block);
    await host.release(entry.target);
  };
  installInstanceValues(host, COMMAND, { flags: { enabled: 0 } }, async (self) => {
    for (const entry of registrations.get(self) ?? []) await drop(entry);
    registrations.delete(self);
    host.destroy(self);
  });
  host.method(COMMAND, false, "addTarget:action:", (self, args) => {
    const target = args(Argument.First);
    if (!target) throw new Error("A remote command target is required.");
    list(self).push({ target, action: args(Argument.Second), block: 0 });
  });
  host.method(COMMAND, false, "addTargetWithHandler:", async (self, args) => {
    const block = await host.copyBlock(args(Argument.First));
    const token = host.alloc(host.classNamed(TARGET));
    list(self).push({ target: token, action: 0, block });
    return host.autorelease(host.retain(token));
  });
  host.method(COMMAND, false, "removeTarget:", async (self, args) => {
    const target = args(Argument.First);
    const kept: Registration[] = [];
    for (const entry of list(self)) {
      if (!target || entry.target === target) await drop(entry);
      else kept.push(entry);
    }
    registrations.set(self, kept);
  });
  host.method(COMMAND, false, "removeTarget:action:", async (self, args) => {
    const [target, action] = [args(Argument.First), args(Argument.Second)];
    const kept: Registration[] = [];
    for (const entry of list(self)) {
      const same = (!target || entry.target === target) && (!action || entry.action === action);
      if (same) await drop(entry);
      else kept.push(entry);
    }
    registrations.set(self, kept);
  });
  installCommandKinds(host);
  installCenter(host);
  installEvents(host);
}

function installCommandKinds(host: ServiceHost): void {
  const parent = (self: number) => host.deallocAs(COMMAND, self);
  host.hostClass(SKIP, COMMAND);
  installInstanceValues(host, SKIP, { objects: ["preferredIntervals"] }, parent);
  host.hostClass(RATE, COMMAND);
  installInstanceValues(host, RATE, { objects: ["supportedPlaybackRates"] }, parent);
  host.hostClass(FEEDBACK, COMMAND);
  installInstanceValues(
    host,
    FEEDBACK,
    { objects: ["localizedTitle"], flags: { active: 0 } },
    parent,
  );
  host.hostClass(RATING, COMMAND);
  const ratings = new Map<number, { minimum: number; maximum: number }>();
  const state = (self: number) => {
    let value = ratings.get(self);
    if (!value) ratings.set(self, (value = { minimum: 0, maximum: DEFAULT_MAXIMUM_RATING }));
    return value;
  };
  for (const [name, key] of [
    ["minimumRating", "minimum"],
    ["maximumRating", "maximum"],
  ] as const) {
    host.method(RATING, false, name, (self) => floatBits(state(self)[key]));
    host.method(RATING, false, `set${name[0]?.toUpperCase()}${name.slice(1)}:`, (self, args) => {
      state(self)[key] = floatFromBits(args(Argument.First));
    });
  }
  host.method(RATING, false, "dealloc", async (self) => {
    ratings.delete(self);
    await parent(self);
  });
}

function installCenter(host: ServiceHost): void {
  host.hostClass(CENTER, "NSObject");
  let shared = 0;
  const commands = new Map<string, number>();
  host.method(CENTER, true, "sharedCommandCenter", (self) => (shared ||= host.alloc(self)));
  for (const [name, className] of COMMANDS)
    host.method(CENTER, false, name, () => {
      let command = commands.get(name);
      if (command === undefined) {
        command = host.alloc(host.classNamed(className));
        commands.set(name, command);
      }
      return command;
    });
}

function installEvents(host: ServiceHost): void {
  for (const [name, parent, getters] of EVENTS) {
    host.hostClass(name, parent);
    for (const getter of getters)
      host.method(name, false, getter, () => (DOUBLE_EVENT_VALUES.has(getter) ? doubleBits(0) : 0));
  }
  host.method("MPRemoteCommandEvent", false, "timestamp", () => doubleBits(0));
}
