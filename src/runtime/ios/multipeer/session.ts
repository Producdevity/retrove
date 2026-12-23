import type { FrameworkHost } from "../frameworks/framework";
import { idleMethods } from "../frameworks/helpers";
import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { delegateAccessors, replyLater } from "../services/host";
import { ERROR_DOMAIN, PeerClass, PeerError } from "./constants";

const CLASS = PeerClass.Session;

/** A session that nobody joins: every send reports that the peer is not connected. */
export function installSessions({ core, service: host }: FrameworkHost): void {
  host.hostClass(CLASS, "NSObject");
  const delegates = new Map<number, number>();
  const values = installInstanceValues(
    host,
    CLASS,
    { objects: ["myPeerID", "securityIdentity"], words: { encryptionPreference: 0 } },
    (self) => {
      delegates.delete(self);
      host.destroy(self);
    },
  );
  delegateAccessors(host, CLASS, delegates);
  const notConnected = (): number => host.error(PeerError.NotConnected, ERROR_DOMAIN);
  const refuse = (error: number): number => {
    if (error) core.memory.write(error, notConnected());
    return 0;
  };
  host.method(CLASS, false, "initWithPeer:", async (self, args) => {
    await values.hold(self, "myPeerID", args(Argument.First));
    return self;
  });
  host.method(
    CLASS,
    false,
    "initWithPeer:securityIdentity:encryptionPreference:",
    async (self, args) => {
      await values.hold(self, "myPeerID", args(Argument.First));
      await values.hold(self, "securityIdentity", args(Argument.Second));
      values.set(self, "encryptionPreference", args(Argument.Third));
      return self;
    },
  );
  host.method(CLASS, false, "connectedPeers", () => host.array([]));
  host.method(CLASS, false, "sendData:toPeers:withMode:error:", (_self, args) =>
    refuse(args(Argument.Fourth)),
  );
  host.method(CLASS, false, "startStreamWithName:toPeer:error:", (_self, args) =>
    refuse(args(Argument.Third)),
  );
  // The result is the progress of a transfer, and none starts.
  host.method(
    CLASS,
    false,
    "sendResourceAtURL:withName:toPeer:withCompletionHandler:",
    async (_self, args) => {
      await replyLater(host, args(Argument.Fourth), () => [notConnected()]);
      return 0;
    },
  );
  host.method(CLASS, false, "nearbyConnectionDataForPeer:withCompletionHandler:", (_self, args) =>
    replyLater(host, args(Argument.Second), () => [
      0,
      host.error(PeerError.Unavailable, ERROR_DOMAIN),
    ]),
  );
  idleMethods(host, CLASS, "disconnect cancelConnectPeer: connectPeer:withNearbyConnectionData:");
}
