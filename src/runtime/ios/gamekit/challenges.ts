import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import type { ServiceHost } from "../services/host";
import { installEmpty, installFailures } from "./failures";
import type { GameCenterReply } from "./offline";

const Class = {
  Challenge: "GKChallenge",
  Achievement: "GKAchievementChallenge",
  Score: "GKScoreChallenge",
  Handler: "GKChallengeEventHandler",
  Achievements: "GKAchievement",
  Scores: "GKScore",
} as const;

/** Challenges exist only between signed-in players, so none is received and none can be sent. */
export function installChallenges(host: ServiceHost, reply: GameCenterReply): void {
  host.hostClass(Class.Challenge, "NSObject");
  host.hostClass(Class.Achievement, Class.Challenge);
  host.hostClass(Class.Score, Class.Challenge);
  installEmpty(host, Class.Challenge, false, [
    "completionDate",
    "issueDate",
    "issuingPlayerID",
    "message",
    "receivingPlayerID",
    "state",
  ]);
  installEmpty(host, Class.Achievement, false, ["achievement"]);
  installEmpty(host, Class.Score, false, ["score"]);
  host.method(Class.Challenge, false, "decline", () => undefined);
  installFailures(host, reply, Class.Challenge, true, [
    ["loadReceivedChallengesWithCompletionHandler:", Argument.First, 1],
  ]);
  installEventHandler(host);
  installReporters(host, reply);
}

function installEventHandler(host: ServiceHost): void {
  const handler = host.hostClass(Class.Handler, "NSObject");
  installInstanceValues(host, Class.Handler, { words: { delegate: 0 } });
  let shared = 0;
  host.method(Class.Handler, true, "challengeEventHandler", () => {
    shared ||= host.alloc(handler);
    return shared;
  });
}

/** Reporting with challenges, and the challenge calls on achievements and scores. */
function installReporters(host: ServiceHost, reply: GameCenterReply): void {
  installFailures(host, reply, Class.Achievements, true, [
    ["reportAchievements:withCompletionHandler:", Argument.Second, 0],
    ["reportAchievements:withEligibleChallenges:withCompletionHandler:", Argument.Third, 0],
  ]);
  installFailures(host, reply, Class.Scores, true, [
    ["reportScores:withEligibleChallenges:withCompletionHandler:", Argument.Third, 0],
  ]);
  installFailures(host, reply, Class.Achievements, false, [
    ["selectChallengeablePlayerIDs:withCompletionHandler:", Argument.Second, 1],
  ]);
  for (const name of [Class.Achievements, Class.Scores]) {
    // Without a player there is nobody to challenge, which Apple reports as a nil controller.
    host.method(
      name,
      false,
      "challengeComposeControllerWithPlayers:message:completionHandler:",
      () => 0,
    );
    host.method(name, false, "issueChallengeToPlayers:message:", () => undefined);
  }
  installEmpty(host, Class.Achievements, false, ["lastReportedDate"]);
}
