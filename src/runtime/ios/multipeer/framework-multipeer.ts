import { WORD_BYTES } from "../abi/scalars";
import { selfNamed, type FrameworkExports, type FrameworkHost } from "../frameworks/framework";
import { installDiscovery } from "./discovery";
import { ERROR_DOMAIN, PeerLimit } from "./constants";
import { installPeers } from "./peers";
import { installSessions } from "./session";

const NUMBERS: ReadonlyMap<string, number> = new Map([
  ["_kMCSessionMinimumNumberOfPeers", PeerLimit.Minimum],
  ["_kMCSessionMaximumNumberOfPeers", PeerLimit.Maximum],
]);

/** MultipeerConnectivity on a device whose radios are off: peers are never found. */
export function install(framework: FrameworkHost): FrameworkExports {
  const { core, service } = framework;
  installPeers(service);
  installSessions(framework);
  installDiscovery(service);
  const slots = new Map<string, number>();
  return {
    strings: new Map(selfNamed(ERROR_DOMAIN)),
    data: (symbol) => {
      const value = NUMBERS.get(symbol);
      if (value === undefined) return undefined;
      const slot = slots.get(symbol) ?? core.memory.zero(WORD_BYTES);
      core.memory.write(slot, value);
      slots.set(symbol, slot);
      return slot;
    },
  };
}
