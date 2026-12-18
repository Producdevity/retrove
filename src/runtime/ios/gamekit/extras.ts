import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { endWhenShown, replyLater, type ServiceHost } from "../services/host";
import { installEmpty, installFailures } from "./failures";
import type { GameCenterReply } from "./offline";

const Class = {
  Player: "GKPlayer",
  Local: "GKLocalPlayer",
  Description: "GKAchievementDescription",
  Leaderboard: "GKLeaderboard",
  Set: "GKLeaderboardSet",
  Banner: "GKNotificationBanner",
  Invite: "GKInvite",
  Compose: "GKFriendRequestComposeViewController",
} as const;
const SCREEN_PARENT = "UINavigationController";
/** No friend request can be sent without a signed-in player, so no recipient is accepted. */
const MAX_RECIPIENTS = 0;
/** The signature callback gets a URL, two data objects and a 64-bit timestamp before the error. */
const SIGNATURE_VALUES = 5;

/** Player, achievement and leaderboard calls beyond loading scores. */
export function installGameCenterExtras(host: ServiceHost, reply: GameCenterReply): void {
  installFailures(host, reply, Class.Player, false, [
    ["loadPhotoForSize:withCompletionHandler:", Argument.Second, 1],
  ]);
  installFailures(host, reply, Class.Local, false, [
    [
      "generateIdentityVerificationSignatureWithCompletionHandler:",
      Argument.First,
      SIGNATURE_VALUES,
    ],
    ["loadChallengableFriendsWithCompletionHandler:", Argument.First, 1],
    ["loadDefaultLeaderboardCategoryIDWithCompletionHandler:", Argument.First, 1],
    ["loadDefaultLeaderboardIdentifierWithCompletionHandler:", Argument.First, 1],
    ["setDefaultLeaderboardCategoryID:completionHandler:", Argument.Second, 0],
    ["setDefaultLeaderboardIdentifier:completionHandler:", Argument.Second, 0],
  ]);
  // Listeners are told about challenges and invitations, and none ever arrives.
  for (const name of ["registerListener:", "unregisterListener:", "unregisterAllListeners"])
    host.method(Class.Local, false, name, () => undefined);
  installEmpty(host, Class.Description, false, [
    "groupIdentifier",
    "image",
    "isHidden",
    "isReplayable",
    "maximumPoints",
  ]);
  installEmpty(host, Class.Description, true, [
    "incompleteAchievementImage",
    "placeholderCompletedAchievementImage",
  ]);
  installFailures(host, reply, Class.Description, false, [
    ["loadImageWithCompletionHandler:", Argument.First, 1],
  ]);
  installLeaderboards(host, reply);
  installBanner(host);
  installScreensAndInvites(host);
}

function installLeaderboards(host: ServiceHost, reply: GameCenterReply): void {
  installFailures(host, reply, Class.Leaderboard, true, [
    ["loadLeaderboardsWithCompletionHandler:", Argument.First, 1],
    ["setDefaultLeaderboard:withCompletionHandler:", Argument.Second, 0],
  ]);
  installEmpty(host, Class.Leaderboard, false, ["groupIdentifier"]);
  installFailures(host, reply, Class.Leaderboard, false, [
    ["loadImageWithCompletionHandler:", Argument.First, 1],
  ]);
  host.hostClass(Class.Set, "NSObject");
  installInstanceValues(host, Class.Set, { objects: ["identifier", "title"] });
  installEmpty(host, Class.Set, false, ["groupIdentifier"]);
  installFailures(host, reply, Class.Set, true, [
    ["loadLeaderboardSetsWithCompletionHandler:", Argument.First, 1],
  ]);
  installFailures(host, reply, Class.Set, false, [
    ["loadImageWithCompletionHandler:", Argument.First, 1],
    ["loadLeaderboardsWithCompletionHandler:", Argument.First, 1],
  ]);
}

/** The banner has no screen to appear on, and Apple's own completes when it is gone. */
function installBanner(host: ServiceHost): void {
  host.hostClass(Class.Banner, "NSObject");
  host.method(Class.Banner, true, "showBannerWithTitle:message:completionHandler:", (_self, args) =>
    replyLater(host, args(Argument.Third), () => []),
  );
  host.method(
    Class.Banner,
    true,
    "showBannerWithTitle:message:duration:completionHandler:",
    (_self, args) => replyLater(host, args(Argument.Fourth), () => []),
  );
}

function installScreensAndInvites(host: ServiceHost): void {
  host.hostClass(Class.Invite, "NSObject");
  installEmpty(host, Class.Invite, false, [
    "inviter",
    "isHosted",
    "playerAttributes",
    "playerGroup",
  ]);
  host.hostClass(Class.Compose, SCREEN_PARENT);
  host.method(Class.Compose, true, "maxNumberOfRecipients", () => MAX_RECIPIENTS);
  const values = installInstanceValues(
    host,
    Class.Compose,
    { words: { composeViewDelegate: 0 } },
    (self) => host.deallocAs(SCREEN_PARENT, self),
  );
  for (const name of [
    "addRecipientsWithEmailAddresses:",
    "addRecipientsWithPlayerIDs:",
    "setMessage:",
  ])
    host.method(Class.Compose, false, name, () => undefined);
  endWhenShown(
    host,
    Class.Compose,
    (self) => values.get(self, "composeViewDelegate"),
    "friendRequestComposeViewControllerDidFinish:",
  );
}
