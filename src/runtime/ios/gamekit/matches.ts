import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { endWhenShown, type ServiceHost } from "../services/host";
import type { GameCenterReply } from "./offline";

const Class = {
  Request: "GKMatchRequest",
  Matchmaker: "GKMatchmaker",
  Screen: "GKMatchmakerViewController",
  Match: "GKMatch",
} as const;
const SCREEN_PARENT = "UINavigationController";
const MINIMUM_PLAYERS = 2;

/** Matchmaking without a signed-in player: no invitation arrives and every search fails. */
export function installMatches(
  host: ServiceHost,
  reply: GameCenterReply,
  error: () => number,
): void {
  for (const name of [Class.Request, Class.Match]) host.hostClass(name, "NSObject");
  installInstanceValues(host, Class.Request, {
    objects: ["playersToInvite"],
    words: {
      minPlayers: MINIMUM_PLAYERS,
      maxPlayers: MINIMUM_PLAYERS,
      playerGroup: 0,
      playerAttributes: 0,
    },
  });
  host.method(Class.Request, false, "init", (self) => self);

  const matchmakerClass = host.hostClass(Class.Matchmaker, "NSObject");
  let shared = 0,
    inviteHandler = 0;
  host.method(Class.Matchmaker, true, "sharedMatchmaker", () => {
    shared ||= host.alloc(matchmakerClass);
    return shared;
  });
  host.method(Class.Matchmaker, false, "inviteHandler", () => inviteHandler);
  host.method(Class.Matchmaker, false, "setInviteHandler:", async (_self, args) => {
    const block = args(Argument.First),
      old = inviteHandler;
    inviteHandler = block ? await host.copyBlock(block) : 0;
    if (old) await host.releaseBlock(old);
  });
  host.method(
    Class.Matchmaker,
    false,
    "findMatchForRequest:withCompletionHandler:",
    (_self, args) => reply(args(Argument.Second), [0]),
  );
  host.method(Class.Matchmaker, false, "cancel", () => undefined);

  host.hostClass(Class.Screen, SCREEN_PARENT);
  const screens = installInstanceValues(
    host,
    Class.Screen,
    { objects: ["matchRequest"], words: { matchmakerDelegate: 0 }, flags: { hosted: 0 } },
    (self) => host.deallocAs(SCREEN_PARENT, self),
  );
  host.method(Class.Screen, false, "initWithMatchRequest:", async (self, args) => {
    await screens.hold(self, "matchRequest", args(Argument.First));
    return self;
  });
  host.method(Class.Screen, false, "initWithInvite:", (self) => self);
  endWhenShown(
    host,
    Class.Screen,
    (self) => screens.get(self, "matchmakerDelegate"),
    "matchmakerViewController:didFailWithError:",
    () => [error()],
  );

  // No match is ever made, so these only answer for an instance an app allocates itself.
  for (const name of ["delegate", "expectedPlayerCount", "playerIDs"])
    host.method(Class.Match, false, name, () => 0);
  for (const name of [
    "sendDataToAllPlayers:withDataMode:error:",
    "sendData:toPlayers:withDataMode:error:",
  ])
    host.method(Class.Match, false, name, () => 0);
  for (const name of ["setDelegate:", "disconnect"])
    host.method(Class.Match, false, name, () => undefined);
}
