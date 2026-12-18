import { floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { GuestArguments, HostMethod } from "../objc/host";
import { structureMethod } from "../uikit/host";
import { createAsset } from "./asset";
import { AvClass, PlayerStatus } from "./constants";
import type { AvHost } from "./host";
import { installPlayerExtras } from "./player-extras";
import { installObservers } from "./player-observers";
import { PlayerControl } from "./player-control";
import { readTime, secondsTime, timeSeconds, writeTime, TIME_WORDS } from "./time";
import type { AvRegistry } from "./state";

const TOLERANCE_WORDS = TIME_WORDS + TIME_WORDS;
const SEEK_VARIANTS: readonly (readonly [string, number | undefined])[] = [
  ["seekToTime:", undefined],
  ["seekToTime:completionHandler:", TIME_WORDS],
  ["seekToTime:toleranceBefore:toleranceAfter:", undefined],
  ["seekToTime:toleranceBefore:toleranceAfter:completionHandler:", TIME_WORDS + TOLERANCE_WORDS],
];

/** Starts a player, optionally with its first item; a player with an item waits for it. */
export async function initialize(
  host: AvHost,
  registry: AvRegistry,
  self: number,
  queue: boolean,
  items: number[],
): Promise<number> {
  const control = new PlayerControl(self, host, registry, queue);
  registry.players.set(self, control);
  if (items.length > 0) {
    control.status = PlayerStatus.Unknown;
    await control.setQueue(items);
  }
  return self;
}

export async function itemFromURL(
  host: AvHost,
  registry: AvRegistry,
  url: number,
): Promise<number> {
  const asset = createAsset(host, registry, host.alloc(host.classNamed(AvClass.UrlAsset)), url);
  const item = await host.send(host.alloc(host.classNamed(AvClass.Item)), "initWithAsset:", [
    asset,
  ]);
  await host.release(asset);
  if (typeof item !== "number") throw new Error("AVPlayerItem initializer did not return an item.");
  return host.autorelease(item);
}

function installFactories(host: AvHost, registry: AvRegistry): void {
  const make = async (klass: number, items: number[]) =>
    host.autorelease(await initialize(host, registry, host.alloc(klass), false, items));
  host.method(AvClass.Player, true, "playerWithURL:", async (klass, args) =>
    make(klass, [await itemFromURL(host, registry, args(Argument.First))]),
  );
  host.method(AvClass.Player, true, "playerWithPlayerItem:", (klass, args) =>
    make(klass, args(Argument.First) ? [args(Argument.First)] : []),
  );
  host.method(AvClass.Player, false, "init", (self) => initialize(host, registry, self, false, []));
  host.method(AvClass.Player, false, "initWithURL:", async (self, args) =>
    initialize(host, registry, self, false, [
      await itemFromURL(host, registry, args(Argument.First)),
    ]),
  );
  host.method(AvClass.Player, false, "initWithPlayerItem:", (self, args) =>
    initialize(host, registry, self, false, args(Argument.First) ? [args(Argument.First)] : []),
  );
}

function installTransport(host: AvHost, registry: AvRegistry): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.Player, false, selector, implementation);
  method("play", (self) => registry.player(self).setRate(1));
  method("pause", (self) => registry.player(self).setRate(0));
  method("setRate:", (self, args) =>
    registry.player(self).setRate(floatFromBits(args(Argument.First))),
  );
  method("rate", (self) => floatBits(registry.player(self).rate));
  method("currentItem", (self) => registry.player(self).current);
  method("replaceCurrentItemWithPlayerItem:", (self, args) => {
    const item = args(Argument.First);
    return registry.player(self).setQueue(item ? [item] : []);
  });
  method("status", (self) => registry.player(self).status);
  method("error", (self) => registry.player(self).error);
  method("actionAtItemEnd", (self) => registry.player(self).action);
  method("setActionAtItemEnd:", (self, args) => {
    registry.player(self).action = args(Argument.First);
  });
  method("volume", (self) => floatBits(registry.player(self).volume));
  method("setVolume:", (self, args) => {
    registry.player(self).setVolume(floatFromBits(args(Argument.First)));
  });
  method("isMuted", (self) => Number(registry.player(self).muted));
  method("setMuted:", (self, args) => {
    registry.player(self).setMuted(!!args(Argument.First));
  });
  host.structure(
    AvClass.Player,
    false,
    "currentTime",
    structureMethod((self, _args, destination) => {
      writeTime(host, destination, secondsTime(registry.player(self).media?.seconds ?? 0));
    }),
  );
}

async function seekPlayer(
  host: AvHost,
  registry: AvRegistry,
  self: number,
  args: GuestArguments,
  handler: number,
): Promise<void> {
  const { media } = registry.player(self);
  const block = handler ? await host.copyBlock(handler) : 0;
  const finished = media ? await media.seek(timeSeconds(readTime(args, Argument.First))) : false;
  if (!block) return;
  host.later(async () => {
    try {
      await host.callBlock(block, [Number(finished)]);
    } finally {
      await host.releaseBlock(block);
    }
  });
}

export function installPlayers(host: AvHost, registry: AvRegistry): void {
  host.hostClass(AvClass.Player, AvClass.Object);
  installFactories(host, registry);
  installTransport(host, registry);
  installObservers(host, registry);
  installPlayerExtras(host, registry);
  for (const [selector, handler] of SEEK_VARIANTS)
    host.method(AvClass.Player, false, selector, (self, args) => {
      void seekPlayer(host, registry, self, args, handler === undefined ? 0 : args(handler));
    });
  host.method(AvClass.Player, false, "dealloc", async (self) => {
    const control = registry.players.get(self);
    registry.players.delete(self);
    await control?.close();
    host.destroy(self);
  });
}
