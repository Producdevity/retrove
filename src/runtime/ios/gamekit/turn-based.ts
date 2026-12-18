import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { endWhenShown, type ServiceHost } from "../services/host";
import { installEmpty, installFailures, type CompletionMethod } from "./failures";
import type { GameCenterReply } from "./offline";

const Class = {
  Match: "GKTurnBasedMatch",
  Participant: "GKTurnBasedParticipant",
  Exchange: "GKTurnBasedExchange",
  Reply: "GKTurnBasedExchangeReply",
  Handler: "GKTurnBasedEventHandler",
  Screen: "GKTurnBasedMatchmakerViewController",
} as const;
const SCREEN_PARENT = "UINavigationController";
/** NSTimeInterval parameters take two words each, which pushes the block past Argument.Sixth. */
const SEVENTH_ARGUMENT = Argument.Sixth + 1;

const MATCH_LOADERS: readonly CompletionMethod[] = [
  ["findMatchForRequest:withCompletionHandler:", Argument.Second, 1],
  ["loadMatchWithID:withCompletionHandler:", Argument.Second, 1],
  ["loadMatchesWithCompletionHandler:", Argument.First, 1],
];
const MATCH_REQUESTS: readonly CompletionMethod[] = [
  ["acceptInviteWithCompletionHandler:", Argument.First, 1],
  ["declineInviteWithCompletionHandler:", Argument.First, 0],
  ["loadMatchDataWithCompletionHandler:", Argument.First, 1],
  ["rematchWithCompletionHandler:", Argument.First, 1],
  ["removeWithCompletionHandler:", Argument.First, 0],
  ["endMatchInTurnWithMatchData:completionHandler:", Argument.Second, 0],
  ["endMatchInTurnWithMatchData:scores:achievements:completionHandler:", Argument.Fourth, 0],
  ["endTurnWithNextParticipant:matchData:completionHandler:", Argument.Third, 0],
  ["endTurnWithNextParticipants:turnTimeout:matchData:completionHandler:", Argument.Fifth, 0],
  [
    "participantQuitInTurnWithOutcome:nextParticipant:matchData:completionHandler:",
    Argument.Fourth,
    0,
  ],
  [
    "participantQuitInTurnWithOutcome:nextParticipants:turnTimeout:matchData:completionHandler:",
    Argument.Sixth,
    0,
  ],
  ["participantQuitOutOfTurnWithOutcome:withCompletionHandler:", Argument.Second, 0],
  ["saveCurrentTurnWithMatchData:completionHandler:", Argument.Second, 0],
  ["saveMergedMatchData:withResolvedExchanges:completionHandler:", Argument.Third, 0],
  [
    "sendExchangeToParticipants:data:localizableMessageKey:arguments:timeout:completionHandler:",
    SEVENTH_ARGUMENT,
    1,
  ],
  [
    "sendReminderToParticipants:localizableMessageKey:arguments:completionHandler:",
    Argument.Fourth,
    0,
  ],
];

/** Turn-based matches live on the server, so no match is ever found, loaded or changed. */
export function installTurnBased(
  host: ServiceHost,
  reply: GameCenterReply,
  error: () => number,
): void {
  for (const name of [Class.Match, Class.Participant, Class.Exchange, Class.Reply])
    host.hostClass(name, "NSObject");
  installFailures(host, reply, Class.Match, true, MATCH_LOADERS);
  installFailures(host, reply, Class.Match, false, MATCH_REQUESTS);
  installEmpty(host, Class.Match, false, [
    "activeExchanges",
    "completedExchanges",
    "creationDate",
    "currentParticipant",
    "exchangeDataMaximumSize",
    "exchangeMaxInitiatedExchangesPerPlayer",
    "exchanges",
    "matchData",
    "matchDataMaximumSize",
    "matchID",
    "message",
    "participants",
    "status",
  ]);
  for (const name of ["setLocalizableMessageWithKey:arguments:", "setMessage:"])
    host.method(Class.Match, false, name, () => undefined);
  installEmpty(host, Class.Participant, false, [
    "lastTurnDate",
    "playerID",
    "status",
    "timeoutDate",
  ]);
  installInstanceValues(host, Class.Participant, { words: { matchOutcome: 0 } });
  installEmpty(host, Class.Exchange, false, [
    "completionDate",
    "data",
    "exchangeID",
    "message",
    "recipients",
    "replies",
    "sendDate",
    "sender",
    "status",
    "timeoutDate",
  ]);
  installFailures(host, reply, Class.Exchange, false, [
    ["cancelWithLocalizableMessageKey:arguments:completionHandler:", Argument.Third, 0],
    ["replyWithLocalizableMessageKey:arguments:data:completionHandler:", Argument.Fourth, 0],
  ]);
  installEmpty(host, Class.Reply, false, ["data", "message", "recipient"]);
  installHandler(host);
  installScreen(host, error);
}

function installHandler(host: ServiceHost): void {
  const handler = host.hostClass(Class.Handler, "NSObject");
  installInstanceValues(host, Class.Handler, { words: { delegate: 0 } });
  let shared = 0;
  host.method(Class.Handler, true, "sharedTurnBasedEventHandler", () => {
    shared ||= host.alloc(handler);
    return shared;
  });
}

function installScreen(host: ServiceHost, error: () => number): void {
  host.hostClass(Class.Screen, SCREEN_PARENT);
  const screens = installInstanceValues(
    host,
    Class.Screen,
    {
      objects: ["matchRequest"],
      words: { turnBasedMatchmakerDelegate: 0, showExistingMatches: 0 },
    },
    (self) => host.deallocAs(SCREEN_PARENT, self),
  );
  host.method(Class.Screen, false, "initWithMatchRequest:", async (self, args) => {
    await screens.hold(self, "matchRequest", args(Argument.First));
    return self;
  });
  endWhenShown(
    host,
    Class.Screen,
    (self) => screens.get(self, "turnBasedMatchmakerDelegate"),
    "turnBasedMatchmakerViewController:didFailWithError:",
    () => [error()],
  );
}
