import { installInstanceValues } from "../objc/instance-values";
import { endWhenShown, type ServiceHost } from "../services/host";

const PARENT = "UINavigationController";
/** Each Game Center screen, its delegate property and the message that says it was closed. */
const SCREENS = [
  ["GKAchievementViewController", "achievementDelegate", "achievementViewControllerDidFinish:"],
  ["GKLeaderboardViewController", "leaderboardDelegate", "leaderboardViewControllerDidFinish:"],
  ["GKGameCenterViewController", "gameCenterDelegate", "gameCenterViewControllerDidFinish:"],
] as const;

/** Game Center screens have nothing to show without a signed-in player, so they close at once. */
export function installGameCenterScreens(host: ServiceHost): void {
  for (const [name, delegate, finished] of SCREENS) {
    host.hostClass(name, PARENT);
    const values = installInstanceValues(
      host,
      name,
      {
        objects: ["category", "leaderboardIdentifier", "leaderboardCategory"],
        words: { [delegate]: 0, timeScope: 0, leaderboardTimeScope: 0, viewState: 0 },
      },
      (self) => host.deallocAs(PARENT, self),
    );
    endWhenShown(host, name, (self) => values.get(self, delegate), finished);
  }
}
