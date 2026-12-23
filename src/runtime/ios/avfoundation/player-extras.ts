import { floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { HostMethod } from "../objc/host";
import { AvClass, Gravity, ItemStatus, PLAYER_FLAGS } from "./constants";
import type { AvHost } from "./host";
import type { PlayerControl } from "./player-control";
import { readTime, timeSeconds } from "./time";
import type { AvRegistry } from "./state";

const GRAVITY_KEY = "externalPlaybackVideoGravity";
/** The clock to play by, which an app may name; the browser plays by its own. */
const CLOCK_KEY = "masterClock";
const CRITERIA_PREFIX = "criteria:";
const NOT_ACTIVE = [
  "isExternalPlaybackActive",
  "isAirPlayVideoActive",
  "outputObscuredDueToInsufficientExternalProtection",
] as const;

async function storeObject(
  host: AvHost,
  control: PlayerControl,
  key: string,
  value: number,
): Promise<void> {
  const previous = control.objects.get(key);
  if (value) control.objects.set(key, host.retain(value));
  else control.objects.delete(key);
  if (previous) await host.release(previous);
}

function installFlags(host: AvHost, registry: AvRegistry): void {
  for (const { key, getter } of PLAYER_FLAGS) {
    const setter = `set${key[0]?.toUpperCase() ?? ""}${key.slice(1)}:`;
    host.method(AvClass.Player, false, getter, (self) =>
      Number(registry.player(self).flags.get(key)),
    );
    host.method(AvClass.Player, false, setter, async (self, args) => {
      const { flags } = registry.player(self);
      const value = !!args(Argument.First);
      if (flags.get(key) === value) return;
      await host.changeValue(self, key, () => void flags.set(key, value));
    });
  }
  for (const name of NOT_ACTIVE) host.method(AvClass.Player, false, name, () => 0);
  host.method(
    AvClass.Player,
    false,
    GRAVITY_KEY,
    (self) => registry.player(self).objects.get(GRAVITY_KEY) ?? host.constant(Gravity.ResizeAspect),
  );
  host.method(AvClass.Player, false, "setExternalPlaybackVideoGravity:", (self, args) =>
    storeObject(host, registry.player(self), GRAVITY_KEY, args(Argument.First)),
  );
  host.method(
    AvClass.Player,
    false,
    CLOCK_KEY,
    (self) => registry.player(self).objects.get(CLOCK_KEY) ?? 0,
  );
  host.method(AvClass.Player, false, "setMasterClock:", (self, args) =>
    storeObject(host, registry.player(self), CLOCK_KEY, args(Argument.First)),
  );
  host.method(
    AvClass.Player,
    false,
    "mediaSelectionCriteriaForMediaCharacteristic:",
    (self, args) =>
      registry.player(self).objects.get(CRITERIA_PREFIX + host.text(args(Argument.First))) ?? 0,
  );
  host.method(
    AvClass.Player,
    false,
    "setMediaSelectionCriteria:forMediaCharacteristic:",
    (self, args) =>
      storeObject(
        host,
        registry.player(self),
        CRITERIA_PREFIX + host.text(args(Argument.Second)),
        args(Argument.First),
      ),
  );
}

/** Calls a copied completion block on the next turn, then releases it. */
export function finishLater(host: AvHost, block: number, finished: boolean): void {
  host.later(async () => {
    try {
      await host.callBlock(block, [Number(finished)]);
    } finally {
      await host.releaseBlock(block);
    }
  });
}

/** Finishes `handler` with whether the item became ready, or with no once it cannot. */
async function preroll(host: AvHost, control: PlayerControl, handler: number): Promise<void> {
  const block = handler ? await host.copyBlock(handler) : 0;
  const { media } = control;
  let done = false;
  let unsubscribe: () => void = () => undefined;
  const finish = (finished: boolean) => {
    if (done) return;
    done = true;
    unsubscribe();
    control.prerolls.delete(finish);
    if (block) finishLater(host, block, finished);
  };
  if (!media || media.status !== ItemStatus.Unknown) {
    finish(media?.status === ItemStatus.ReadyToPlay);
    return;
  }
  control.prerolls.add(finish);
  unsubscribe = media.subscribe((change) => {
    if (change === "status") finish(media.status === ItemStatus.ReadyToPlay);
  });
}

/** Properties and transport calls AVPlayer has beyond play, pause and its current item. */
export function installPlayerExtras(host: AvHost, registry: AvRegistry): void {
  installFlags(host, registry);
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.Player, false, selector, implementation);
  method("seekToDate:", () => undefined);
  method("seekToDate:completionHandler:", async (self, args) => {
    registry.player(self);
    const handler = args(Argument.Second);
    if (handler) finishLater(host, await host.copyBlock(handler), false);
  });
  method("prerollAtRate:completionHandler:", (self, args) =>
    preroll(host, registry.player(self), args(Argument.Second)),
  );
  method("cancelPendingPrerolls", (self) => {
    for (const finish of [...registry.player(self).prerolls]) finish(false);
  });
  method("setRate:time:atHostTime:", async (self, args) => {
    const control = registry.player(self);
    const rate = floatFromBits(args(Argument.First));
    const seconds = timeSeconds(readTime(args, Argument.Second));
    if (control.media && !Number.isNaN(seconds)) await control.media.seek(seconds);
    await control.setRate(rate);
  });
}
