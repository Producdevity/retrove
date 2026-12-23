import { WORD_BYTES } from "../../abi/scalars";
import type { CallGuest } from "../../libc/system/types";

/** CFStreamClientContext: a version, info, then its retain, release and description callbacks. */
const Context = { Info: 1, Retain: 2, Release: 3 } as const;

/** The callback a CFReadStream or CFWriteStream has for its events. */
export interface StreamClient {
  /** The CFStreamEventType values it is called for. */
  readonly events: number;
  call(stream: number, event: number): Promise<void>;
  release(): Promise<void>;
}
export const NO_CLIENT: StreamClient = {
  events: 0,
  call: () => Promise.resolve(),
  release: () => Promise.resolve(),
};

export async function streamClient(
  host: { readonly read: (address: number) => number; readonly callGuest: CallGuest },
  events: number,
  callback: number,
  context: number,
): Promise<StreamClient> {
  if (!callback || !events) return NO_CLIENT;
  const word = (index: number) => (context ? host.read(context + index * WORD_BYTES) : 0);
  const retain = word(Context.Retain),
    release = word(Context.Release);
  const info = retain ? await host.callGuest(retain, [word(Context.Info)]) : word(Context.Info);
  return {
    events,
    call: async (stream, event) => {
      await host.callGuest(callback, [stream, event, info]);
    },
    release: async () => {
      if (release && info) await host.callGuest(release, [info]);
    },
  };
}
