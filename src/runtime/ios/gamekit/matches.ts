import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { endWhenShown, replyLater, type ServiceHost } from "../services/host";
import { installFailures } from "./failures";
import type { GameCenterReply } from "./offline";
import { swapEntry, swapHeld } from "../objc/swap-held";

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
  installRequest(host);

  const matchmakerClass = host.hostClass(Class.Matchmaker, "NSObject");
  const invites = { handler: 0 };
  let shared = 0;
  host.method(Class.Matchmaker, true, "sharedMatchmaker", () => {
    shared ||= host.alloc(matchmakerClass);
    return shared;
  });
  host.method(Class.Matchmaker, false, "inviteHandler", () => invites.handler);
  host.method(Class.Matchmaker, false, "setInviteHandler:", async (_self, args) => {
    const block = args(Argument.First) ? await host.copyBlock(args(Argument.First)) : 0;
    await swapHeld(invites, "handler", block, (old) => host.releaseBlock(old));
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
    {
      objects: ["matchRequest", "defaultInvitationMessage"],
      words: { matchmakerDelegate: 0 },
      flags: { hosted: 0 },
    },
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
  installMatchRequests(host, reply);
  for (const name of ["addPlayersToMatch:", "setHostedPlayer:connected:", "setHostedPlayerReady:"])
    host.method(Class.Screen, false, name, () => undefined);
}

/** The most players a match can have, by GKMatchType: peer to peer, hosted and turn based. */
const PEER_TO_PEER_PLAYERS = 4;
const SERVER_PLAYERS = 16;
const MAXIMUM_PLAYERS = [PEER_TO_PEER_PLAYERS, SERVER_PLAYERS, SERVER_PLAYERS] as const;

function installRequest(host: ServiceHost): void {
  const handlers = new Map<number, number>();
  installInstanceValues(
    host,
    Class.Request,
    {
      objects: ["playersToInvite", "inviteMessage"],
      words: {
        minPlayers: MINIMUM_PLAYERS,
        maxPlayers: MINIMUM_PLAYERS,
        playerGroup: 0,
        playerAttributes: 0,
        defaultNumberOfPlayers: 0,
      },
    },
    async (self) => {
      const handler = handlers.get(self);
      handlers.delete(self);
      if (handler) await host.releaseBlock(handler);
      host.destroy(self);
    },
  );
  host.method(Class.Request, false, "init", (self) => self);
  host.method(Class.Request, true, "maxPlayersAllowedForMatchOfType:", (_self, args) => {
    const [peerToPeer] = MAXIMUM_PLAYERS;
    return MAXIMUM_PLAYERS[args(Argument.First)] ?? peerToPeer;
  });
  host.method(Class.Request, false, "inviteeResponseHandler", (self) => handlers.get(self) ?? 0);
  host.method(Class.Request, false, "setInviteeResponseHandler:", async (self, args) => {
    const block = args(Argument.First) ? await host.copyBlock(args(Argument.First)) : 0;
    await swapEntry(handlers, self, block, (old) => host.releaseBlock(old));
  });
}

/** Match lookups fail like a search: nobody is signed in to answer them. */
function installMatchRequests(host: ServiceHost, reply: GameCenterReply): void {
  installFailures(host, reply, Class.Match, false, [
    ["rematchWithCompletionHandler:", Argument.First, 1],
  ]);
  host.method(Class.Match, false, "chooseBestHostPlayerWithCompletionHandler:", (_self, args) =>
    replyLater(host, args(Argument.First), () => [0]),
  );
  host.method(Class.Match, false, "voiceChatWithName:", () => 0);
  installFailures(host, reply, Class.Matchmaker, false, [
    ["addPlayersToMatch:matchRequest:completionHandler:", Argument.Third, 0],
    ["findPlayersForHostedMatchRequest:withCompletionHandler:", Argument.Second, 1],
    ["matchForInvite:completionHandler:", Argument.Second, 1],
    ["queryActivityWithCompletionHandler:", Argument.First, 1],
    ["queryPlayerGroupActivity:withCompletionHandler:", Argument.Second, 1],
  ]);
  // Nobody is nearby, so the reachability handler is never called.
  for (const name of [
    "cancelInviteToPlayer:",
    "finishMatchmakingForMatch:",
    "startBrowsingForNearbyPlayersWithReachableHandler:",
    "stopBrowsingForNearbyPlayers",
  ])
    host.method(Class.Matchmaker, false, name, () => undefined);
}
