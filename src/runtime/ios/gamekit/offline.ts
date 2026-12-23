import { Argument } from "../objc/host";
import { replyLater, type ServiceHost } from "../services/host";
import { installAchievements } from "./achievements";
import { installChallenges } from "./challenges";
import { GAME_KIT_DOMAIN, GKError } from "./constants";
import { installGameCenterExtras } from "./extras";
import { installMatches } from "./matches";
import { installGameCenterScreens } from "./screens";
import { installScores } from "./scores";
import { installSessions } from "./session";
import { installTurnBased } from "./turn-based";
import { installVoiceChat } from "./voice-chat";
import { swapHeld } from "../objc/swap-held";

export const AUTHENTICATION_CHANGED = "GKPlayerAuthenticationDidChangeNotificationName";

/**
 * Game Center as on a device whose player never signs in: sign-in reports cancellation and
 * every network request reports that no player is authenticated, on the next run loop turn.
 */
export function installOfflineGameKit(host: ServiceHost): void {
  host.hostClass("GKPlayer", "NSObject");
  const player = host.hostClass("GKLocalPlayer", "GKPlayer");
  for (const name of ["isFriend", "playerID", "alias", "displayName"])
    host.method("GKPlayer", false, name, () => 0);
  installGameCenterScreens(host);
  for (const name of ["GKScore", "GKAchievement", "GKLeaderboard", "GKAchievementDescription"])
    host.hostClass(name, "NSObject");
  let local = 0;
  const error = (code: number) => host.error(code, GAME_KIT_DOMAIN);
  const reply: Reply = (block, code, leading) =>
    replyLater(host, block, () => [...leading, error(code)]);
  host.method("GKLocalPlayer", true, "localPlayer", () => {
    local ||= host.alloc(player);
    return local;
  });
  for (const [name, value] of [
    ["isAuthenticated", 0],
    ["isUnderage", 0],
    ["friends", 0],
  ] as const)
    host.method("GKLocalPlayer", false, name, () => value);
  installSignIn(host, reply);
  host.method("GKLocalPlayer", false, "loadFriendsWithCompletionHandler:", (_self, args) =>
    reply(args(Argument.First), GKError.NotAuthenticated, [0]),
  );
  host.method("GKPlayer", true, "loadPlayersForIdentifiers:withCompletionHandler:", (_self, args) =>
    reply(args(Argument.Second), GKError.NotAuthenticated, [0]),
  );
  installScores(host);
  installAchievements(host);
  installRequests(host, reply);
  installMatches(
    host,
    (block, leading) => reply(block, GKError.NotAuthenticated, leading),
    () => error(GKError.NotAuthenticated),
  );
  for (const getter of ["identifier", "title", "achievedDescription", "unachievedDescription"])
    host.method("GKAchievementDescription", false, getter, () => 0);
  const unavailable = (block: number, leading: number[]) =>
    reply(block, GKError.NotAuthenticated, leading);
  installGameCenterExtras(host, unavailable);
  installChallenges(host, unavailable);
  installTurnBased(host, unavailable, () => error(GKError.NotAuthenticated));
  installSessions(host);
  installVoiceChat(host);
}

/** Answers a completion block with `leading` values and the not-signed-in error. */
export type GameCenterReply = (block: number, leading: number[]) => Promise<void>;
type Reply = (block: number, code: number, leading: number[]) => Promise<void>;
/** GameKit keeps the handler and signs in again each time the app returns to the foreground. */
function installSignIn(host: ServiceHost, reply: Reply): void {
  let signIn: (() => Promise<void>) | undefined;
  const kept = { block: 0 };
  let handler = 0;
  const register = async (self: number, block: number, leading: number[]) => {
    const copy = block ? await host.copyBlock(block) : 0;
    await swapHeld(kept, "block", copy, (old) => host.releaseBlock(old));
    // Apps leave their waiting state on the notification, even when the player cancelled.
    signIn = async () => {
      await reply(kept.block, GKError.Cancelled, leading);
      host.later(() => host.post(AUTHENTICATION_CHANGED, self));
    };
    await signIn();
  };
  host.onForeground(() => {
    if (signIn) host.later(signIn);
  });
  host.method("GKLocalPlayer", false, "authenticateWithCompletionHandler:", (self, args) =>
    register(self, args(Argument.First), []),
  );
  host.method("GKLocalPlayer", false, "setAuthenticateHandler:", async (self, args) => {
    await register(self, args(Argument.First), [0]);
    handler = kept.block;
  });
  host.method("GKLocalPlayer", false, "authenticateHandler", () => handler);
}
function installRequests(host: ServiceHost, reply: Reply): void {
  host.method("GKScore", false, "reportScoreWithCompletionHandler:", (_self, args) =>
    reply(args(Argument.First), GKError.NotAuthenticated, []),
  );
  host.method("GKScore", true, "reportScores:withCompletionHandler:", (_self, args) =>
    reply(args(Argument.Second), GKError.NotAuthenticated, []),
  );
  host.method("GKAchievement", false, "reportAchievementWithCompletionHandler:", (_self, args) =>
    reply(args(Argument.First), GKError.NotAuthenticated, []),
  );
  host.method("GKAchievement", true, "loadAchievementsWithCompletionHandler:", (_self, args) =>
    reply(args(Argument.First), GKError.NotAuthenticated, [0]),
  );
  host.method("GKAchievement", true, "resetAchievementsWithCompletionHandler:", (_self, args) =>
    reply(args(Argument.First), GKError.NotAuthenticated, []),
  );
  host.method(
    "GKAchievementDescription",
    true,
    "loadAchievementDescriptionsWithCompletionHandler:",
    (_self, args) => reply(args(Argument.First), GKError.NotAuthenticated, [0]),
  );
  host.method("GKLeaderboard", false, "loadScoresWithCompletionHandler:", (_self, args) =>
    reply(args(Argument.First), GKError.NotAuthenticated, [0]),
  );
  host.method("GKLeaderboard", true, "loadCategoriesWithCompletionHandler:", (_self, args) =>
    reply(args(Argument.First), GKError.NotAuthenticated, [0, 0]),
  );
}
