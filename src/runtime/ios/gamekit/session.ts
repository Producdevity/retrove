import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { failLater, type ServiceHost } from "../services/host";
import { installEmpty } from "./failures";
import { SESSION_DOMAIN, SessionError } from "./constants";

const Class = {
  Session: "GKSession",
  Picker: "GKPeerPickerController",
} as const;

/**
 * GKSession and the peer picker are Bluetooth and Bonjour peer-to-peer features. No peer is
 * ever reachable, so sessions cannot become available and every connection fails.
 */
export function installSessions(host: ServiceHost): void {
  host.hostClass(Class.Session, "NSObject");
  const values = installInstanceValues(host, Class.Session, {
    objects: ["sessionID", "displayName"],
    words: { delegate: 0, sessionMode: 0 },
    doubles: { disconnectTimeout: 0 },
  });
  const fail = (self: number, selector: string, leading: number[], code: number) =>
    failLater(
      host,
      () => values.get(self, "delegate"),
      selector,
      [self, ...leading],
      () => host.error(code, SESSION_DOMAIN),
    );
  const report = (pointer: number, code: number): number => {
    if (pointer) host.write(pointer, host.error(code, SESSION_DOMAIN));
    return 0;
  };
  host.method(
    Class.Session,
    false,
    "initWithSessionID:displayName:sessionMode:",
    async (self, args) => {
      await values.hold(self, "sessionID", args(Argument.First));
      await values.hold(self, "displayName", args(Argument.Second));
      values.set(self, "sessionMode", args(Argument.Third));
      return self;
    },
  );
  installEmpty(host, Class.Session, false, ["isAvailable", "peerID", "displayNameForPeer:"]);
  host.method(Class.Session, false, "peersWithConnectionState:", () => host.array([]));
  host.method(Class.Session, false, "setAvailable:", (self, args) => {
    if (args(Argument.First))
      fail(self, "session:didFailWithError:", [], SessionError.CannotEnable);
  });
  host.method(Class.Session, false, "connectToPeer:withTimeout:", (self, args) =>
    fail(
      self,
      "session:connectionWithPeerFailed:withError:",
      [args(Argument.First)],
      SessionError.PeerNotFound,
    ),
  );
  for (const name of [
    "cancelConnectToPeer:",
    "denyConnectionFromPeer:",
    "disconnectFromAllPeers",
    "disconnectPeerFromAllPeers:",
    "setDataReceiveHandler:withContext:",
  ])
    host.method(Class.Session, false, name, () => undefined);
  host.method(Class.Session, false, "acceptConnectionFromPeer:error:", (_self, args) =>
    report(args(Argument.Second), SessionError.PeerNotFound),
  );
  host.method(Class.Session, false, "sendData:toPeers:withDataMode:error:", (_self, args) =>
    report(args(Argument.Fourth), SessionError.NotConnected),
  );
  host.method(Class.Session, false, "sendDataToAllPeers:withDataMode:error:", (_self, args) =>
    report(args(Argument.Third), SessionError.NotConnected),
  );
  installPicker(host);
}

function installPicker(host: ServiceHost): void {
  host.hostClass(Class.Picker, "NSObject");
  const values = installInstanceValues(host, Class.Picker, {
    words: { delegate: 0, connectionTypesMask: 0 },
  });
  host.method(Class.Picker, false, "isVisible", () => 0);
  host.method(Class.Picker, false, "show", (self) => {
    host.later(async () => {
      const delegate = values.get(self, "delegate");
      if (delegate) await host.send(delegate, "peerPickerControllerDidCancel:", [self], true);
    });
  });
  host.method(Class.Picker, false, "dismiss", () => undefined);
}
