import { WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { ServiceHost } from "../services/host";
import { structureMethod, type UIKitHost } from "../uikit/host";

const LEADERBOARD = "GKLeaderboard";
/** The 25 best scores. */
const DEFAULT_RANGE = { location: 1, length: 25 } as const;

/** Which scores a leaderboard query asks for; ranks start at 1. */
export function installLeaderboardRange(host: ServiceHost & Pick<UIKitHost, "structure">): void {
  const ranges = new Map<number, { location: number; length: number }>();
  host.method(LEADERBOARD, false, "setRange:", (self, args) => {
    ranges.set(self, { location: args(Argument.First), length: args(Argument.Second) });
  });
  host.structure(
    LEADERBOARD,
    false,
    "range",
    structureMethod((self, _args, destination) => {
      const { location, length } = ranges.get(self) ?? DEFAULT_RANGE;
      host.write(destination, location);
      host.write(destination + WORD_BYTES, length);
    }),
  );
  host.method(LEADERBOARD, false, "dealloc", (self) => {
    ranges.delete(self);
    return host.deallocAs("NSObject", self);
  });
}
