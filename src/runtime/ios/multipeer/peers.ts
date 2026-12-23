import { Argument } from "../objc/host";
import { GuestRaise } from "../objc/guest-raise";
import type { ServiceHost } from "../services/host";
import { PeerClass } from "./constants";

const CLASS = PeerClass.Peer;
const MAXIMUM_NAME_BYTES = 63;

/** MCPeerID: a name for a device, where two of the same name are still different peers. */
export function installPeers(host: ServiceHost): void {
  const names = new Map<number, string>();
  host.hostClass(CLASS, "NSObject");
  host.method(CLASS, false, "initWithDisplayName:", (self, args) => {
    const name = args(Argument.First) ? host.text(args(Argument.First)) : "";
    if (!name || new TextEncoder().encode(name).length > MAXIMUM_NAME_BYTES)
      throw new GuestRaise("NSInvalidArgumentException", `Invalid displayName '${name}'`);
    names.set(self, name);
    return self;
  });
  host.method(CLASS, false, "displayName", (self) => host.string(names.get(self) ?? ""));
  host.method(CLASS, false, "copy", (self) => host.retain(self));
  host.method(CLASS, false, "dealloc", (self) => {
    names.delete(self);
    host.destroy(self);
  });
}
