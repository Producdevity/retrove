import { Argument } from "../objc/host";
import { installInstanceValues, type InstanceValues } from "../objc/instance-values";
import type { ServiceHost } from "../services/host";

const SCORE = "GKScore";
const LEADERBOARD = "GKLeaderboard";
const WORD_BITS = 32n;
const ZERO = 0n;
/** GKLeaderboardTimeScopeAllTime and GKLeaderboardPlayerScopeGlobal. */
const TIME_SCOPE_ALL = 2;
const PLAYER_SCOPE_GLOBAL = 0;

/** iOS 7 renamed category and identifier; both names read and write one value. */
function aliases(
  host: ServiceHost,
  className: string,
  values: InstanceValues,
  name: string,
  selectors: readonly (readonly [string, string])[],
): void {
  for (const [getter, setter] of selectors) {
    host.method(className, false, getter, (self) => values.get(self, name));
    host.method(className, false, setter, (self, args) =>
      values.hold(self, name, args(Argument.First)),
    );
  }
}

function installScore(host: ServiceHost): void {
  const numbers = new Map<string, Map<number, bigint>>();
  const values = installInstanceValues(
    host,
    SCORE,
    { objects: ["category"], words: { shouldSetDefaultLeaderboard: 0 } },
    (self) => {
      for (const stored of numbers.values()) stored.delete(self);
      host.destroy(self);
    },
  );
  aliases(host, SCORE, values, "category", [
    ["leaderboardIdentifier", "setLeaderboardIdentifier:"],
  ]);
  for (const [getter, setter] of [
    ["value", "setValue:"],
    ["context", "setContext:"],
  ] as const) {
    const stored = new Map<number, bigint>();
    numbers.set(getter, stored);
    host.method(SCORE, false, getter, (self) => stored.get(self) ?? ZERO);
    host.method(SCORE, false, setter, (self, args) => {
      stored.set(
        self,
        BigInt(args(Argument.First) >>> 0) | (BigInt(args(Argument.Second) >>> 0) << WORD_BITS),
      );
    });
  }
  // Only Game Center fills these in.
  for (const getter of ["formattedValue", "rank", "playerID", "date"])
    host.method(SCORE, false, getter, () => 0);
  host.method(SCORE, false, "init", (self) => self);
  host.method(SCORE, false, "initWithLeaderboardIdentifier:forPlayer:", async (self, args) => {
    await values.hold(self, "category", args(Argument.First));
    return self;
  });
  for (const initializer of ["initWithCategory:", "initWithLeaderboardIdentifier:"])
    host.method(SCORE, false, initializer, async (self, args) => {
      await values.hold(self, "category", args(Argument.First));
      return self;
    });
}

function installLeaderboard(host: ServiceHost): void {
  const values = installInstanceValues(host, LEADERBOARD, {
    objects: ["category"],
    words: { timeScope: TIME_SCOPE_ALL, playerScope: PLAYER_SCOPE_GLOBAL },
  });
  aliases(host, LEADERBOARD, values, "category", [["identifier", "setIdentifier:"]]);
  for (const getter of ["localPlayerScore", "maxRange", "scores", "title", "isLoading"])
    host.method(LEADERBOARD, false, getter, () => 0);
  host.method(LEADERBOARD, false, "setRange:", () => undefined);
  host.method(LEADERBOARD, false, "init", (self) => self);
  host.method(LEADERBOARD, false, "initWithPlayerIDs:", (self) => self);
}

/** The values apps set on scores and leaderboard queries; sending them needs a signed-in player. */
export function installScores(host: ServiceHost): void {
  installScore(host);
  installLeaderboard(host);
}
