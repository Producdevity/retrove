import { idleMethods } from "../frameworks/helpers";
import { installInstanceValues } from "../objc/instance-values";
import { delegateAccessors, endWhenShown, failLater, type ServiceHost } from "../services/host";
import { ERROR_DOMAIN, PeerClass, PeerError, PeerLimit } from "./constants";

const CONTROLLER = "UIViewController";

interface Discovery {
  readonly name: string;
  readonly parent: string;
  /** Each initializer with the properties its arguments set, all of them objects. */
  readonly initializers: Readonly<Record<string, readonly string[]>>;
  readonly words?: Readonly<Record<string, number>>;
}
const DISCOVERIES: readonly Discovery[] = [
  {
    name: PeerClass.Advertiser,
    parent: "NSObject",
    initializers: {
      "initWithPeer:discoveryInfo:serviceType:": ["myPeerID", "discoveryInfo", "serviceType"],
    },
  },
  {
    name: PeerClass.Browser,
    parent: "NSObject",
    initializers: { "initWithPeer:serviceType:": ["myPeerID", "serviceType"] },
  },
  {
    name: PeerClass.Assistant,
    parent: "NSObject",
    initializers: {
      "initWithServiceType:discoveryInfo:session:": ["serviceType", "discoveryInfo", "session"],
    },
  },
  {
    name: PeerClass.Controller,
    parent: CONTROLLER,
    initializers: {
      "initWithServiceType:session:": ["serviceType", "session"],
      "initWithBrowser:session:": ["browser", "session"],
    },
    words: {
      minimumNumberOfPeers: PeerLimit.Minimum,
      maximumNumberOfPeers: PeerLimit.Maximum,
    },
  },
];

/** Stores what an app describes; returns the delegates by instance. */
function installDescription(host: ServiceHost, discovery: Discovery): Map<number, number> {
  const { name, parent, initializers, words = {} } = discovery;
  host.hostClass(name, parent);
  const delegates = new Map<number, number>();
  const values = installInstanceValues(
    host,
    name,
    { objects: [...new Set(Object.values(initializers).flat())], words },
    async (self) => {
      delegates.delete(self);
      await host.deallocAs(parent, self);
    },
  );
  delegateAccessors(host, name, delegates);
  for (const [selector, properties] of Object.entries(initializers))
    host.method(name, false, selector, async (self, args) => {
      for (const [index, property] of properties.entries())
        await values.hold(self, property, args(index));
      return self;
    });
  return delegates;
}

/** Advertising and browsing, which cannot start, and the browser screen, which is cancelled. */
export function installDiscovery(host: ServiceHost): void {
  const delegates = new Map(
    DISCOVERIES.map((discovery) => [discovery.name, installDescription(host, discovery)]),
  );
  const fails = (name: string, start: string, selector: string): void =>
    host.method(name, false, start, (self) =>
      failLater(
        host,
        () => delegates.get(name)?.get(self) ?? 0,
        selector,
        [self],
        () => host.error(PeerError.Unavailable, ERROR_DOMAIN),
      ),
    );
  fails(PeerClass.Advertiser, "startAdvertisingPeer", "advertiser:didNotStartAdvertisingPeer:");
  fails(PeerClass.Browser, "startBrowsingForPeers", "browser:didNotStartBrowsingForPeers:");
  idleMethods(host, PeerClass.Advertiser, "stopAdvertisingPeer");
  idleMethods(
    host,
    PeerClass.Browser,
    "stopBrowsingForPeers invitePeer:toSession:withContext:timeout:",
  );
  idleMethods(host, PeerClass.Assistant, "start stop");
  endWhenShown(
    host,
    PeerClass.Controller,
    (self) => delegates.get(PeerClass.Controller)?.get(self) ?? 0,
    "browserViewControllerWasCancelled:",
  );
}
