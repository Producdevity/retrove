import { doubleBits, doubleFromBits } from "../abi/scalars";
import { Argument, type FoundationHost } from "../objc/host";

const CLASS = "GKAchievement";
const COMPLETE_PERCENT = 100;
interface Achievement {
  identifier: string | undefined;
  percent: number;
  banner: boolean;
  playerID: string | undefined;
}

/** GKAchievement's own values; reporting them needs a signed-in player. */
export function installAchievements(host: FoundationHost): void {
  const achievements = new Map<number, Achievement>();
  const state = (self: number): Achievement => {
    let value = achievements.get(self);
    if (!value) {
      value = { identifier: undefined, percent: 0, banner: false, playerID: undefined };
      achievements.set(self, value);
    }
    return value;
  };
  const name = (pointer: number) => (pointer ? host.text(pointer) : undefined);
  host.method(CLASS, false, "init", (self) => self);
  host.method(CLASS, false, "initWithIdentifier:", (self, args) => {
    state(self).identifier = name(args(Argument.First));
    return self;
  });
  host.method(CLASS, false, "initWithIdentifier:forPlayer:", (self, args) => {
    state(self).identifier = name(args(Argument.First));
    state(self).playerID = name(args(Argument.Second));
    return self;
  });
  host.method(CLASS, false, "playerID", (self) => {
    const { playerID } = state(self);
    return playerID === undefined ? 0 : host.string(playerID);
  });
  host.method(CLASS, false, "identifier", (self) => {
    const { identifier } = state(self);
    return identifier === undefined ? 0 : host.string(identifier);
  });
  host.method(CLASS, false, "setIdentifier:", (self, args) => {
    state(self).identifier = name(args(Argument.First));
  });
  host.method(CLASS, false, "percentComplete", (self) => doubleBits(state(self).percent));
  host.method(CLASS, false, "setPercentComplete:", (self, args) => {
    state(self).percent = doubleFromBits(args(Argument.First), args(Argument.Second));
  });
  host.method(CLASS, false, "isCompleted", (self) =>
    Number(state(self).percent >= COMPLETE_PERCENT),
  );
  for (const getter of ["isHidden"]) host.method(CLASS, false, getter, () => 0);
  host.method(CLASS, false, "showsCompletionBanner", (self) => Number(state(self).banner));
  host.method(CLASS, false, "setShowsCompletionBanner:", (self, args) => {
    state(self).banner = Boolean(args(Argument.First));
  });
  host.method(CLASS, false, "dealloc", (self) => {
    achievements.delete(self);
    host.destroy(self);
  });
}
