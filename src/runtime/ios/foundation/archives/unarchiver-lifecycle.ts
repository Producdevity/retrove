import { Argument } from "../../objc/host";
import { installCoderVersions } from "./coder-base";
import { installSecureCoding } from "./secure-coding";
import { installUnarchiverOptions, notifyDelegate } from "./unarchiver-options";
import {
  UNARCHIVER,
  keyedField,
  type Decoder,
  type DecoderStates,
  type UnarchiverHost,
} from "./unarchiver-state";
import { installValues } from "./unarchiver-values";

const WILL_FINISH = "unarchiverWillFinish:";
const DID_FINISH = "unarchiverDidFinish:";

/** Keyed lookups, options, secure coding, finishing and teardown of a reading unarchiver. */
export function installLifecycle(
  host: UnarchiverHost,
  decoders: Map<number, Decoder>,
  state: DecoderStates,
  globalClasses: Map<string, number>,
) {
  host.method(UNARCHIVER, false, "allowsKeyedCoding", () => 1);
  host.method(UNARCHIVER, false, "containsValueForKey:", (self, args) =>
    Number(keyedField(host, state(self), args(Argument.First)) !== undefined),
  );
  host.method(UNARCHIVER, false, "decodeObjectForKey:", (self, args) =>
    state(self).graph.decode(keyedField(host, state(self), args(Argument.First))),
  );
  installValues(host, state);
  installUnarchiverOptions(host, state, globalClasses);
  installCoderVersions(host, UNARCHIVER);
  installSecureCoding(host, {
    className: UNARCHIVER,
    get: (self) => decoders.get(self)?.secure ?? false,
    set: (self, value) => {
      state(self).secure = value;
    },
  });
  host.method(UNARCHIVER, false, "finishDecoding", async (self) => {
    if (decoders.get(self)?.finished) return;
    const decoder = state(self);
    await notifyDelegate(host, decoder, WILL_FINISH, [self]);
    decoder.finished = true;
    await notifyDelegate(host, decoder, DID_FINISH, [self]);
  });
  host.method(UNARCHIVER, false, "dealloc", async (self) => {
    const decoder = decoders.get(self);
    decoders.delete(self);
    try {
      await decoder?.graph.dispose();
      for (const buffer of decoder?.buffers.values() ?? []) await host.release(buffer);
    } finally {
      host.destroy(self);
    }
  });
}
