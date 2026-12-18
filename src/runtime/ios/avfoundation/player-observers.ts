import { Argument } from "../objc/host";
import { AvClass } from "./constants";
import type { AvHost } from "./host";
import { readTime, secondsTime, timeSeconds, timeWords, TIME_WORDS } from "./time";
import type { PlayerControl } from "./player-control";
import type { AvRegistry } from "./state";

const QUEUE_AFTER_INTERVAL = TIME_WORDS;
const QUEUE_AFTER_TIMES = 1;

/** Runs the observer's block on its queue, or the main queue, with its arguments. */
function invoke(host: AvHost, queue: number, block: number, args: readonly number[]): void {
  host.later(() => host.enqueue(queue, block, args));
}

async function boundaryTimes(host: AvHost, array: number): Promise<number[]> {
  const count = Number(await host.send(array, "count"));
  const times: number[] = [];
  for (let index = 0; index < count; index++) {
    const value = Number(await host.send(array, "objectAtIndex:", [index]));
    const words = await host.sendStructure(value, "CMTimeValue", [], TIME_WORDS);
    times.push(timeSeconds(readTime((at) => words[at] ?? 0, 0)));
  }
  return times;
}

/** Hands the guest a token for `add`; the player keeps the block until the token is removed. */
function token(host: AvHost, control: PlayerControl, block: number, add: () => number): number {
  const pointer = host.alloc(host.classNamed(AvClass.TimeObserver));
  control.registrations.set(pointer, { block, id: add() });
  return host.autorelease(pointer);
}

export function installObservers(host: AvHost, registry: AvRegistry): void {
  host.hostClass(AvClass.TimeObserver, AvClass.Object);
  host.method(
    AvClass.Player,
    false,
    "addPeriodicTimeObserverForInterval:queue:usingBlock:",
    async (self, args) => {
      const interval = timeSeconds(readTime(args, Argument.First));
      const queue = args(QUEUE_AFTER_INTERVAL);
      const block = await host.copyBlock(args(QUEUE_AFTER_INTERVAL + 1));
      const { observers } = registry.player(self);
      return token(host, registry.player(self), block, () =>
        observers.addPeriodic(interval, (seconds) =>
          invoke(host, queue, block, timeWords(secondsTime(seconds))),
        ),
      );
    },
  );
  host.method(
    AvClass.Player,
    false,
    "addBoundaryTimeObserverForTimes:queue:usingBlock:",
    async (self, args) => {
      const times = await boundaryTimes(host, args(Argument.First));
      const queue = args(QUEUE_AFTER_TIMES);
      const block = await host.copyBlock(args(QUEUE_AFTER_TIMES + 1));
      const { observers } = registry.player(self);
      return token(host, registry.player(self), block, () =>
        observers.addBoundary(times, () => invoke(host, queue, block, [])),
      );
    },
  );
  host.method(AvClass.Player, false, "removeTimeObserver:", async (self, args) => {
    const control = registry.player(self);
    const registration = control.registrations.get(args(Argument.First));
    if (!registration) return;
    control.registrations.delete(args(Argument.First));
    control.observers.remove(registration.id);
    await host.releaseBlock(registration.block);
  });
}
