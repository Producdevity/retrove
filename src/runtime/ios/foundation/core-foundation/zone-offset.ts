import type { Bridge } from "./bridge";
import type { CoreFoundationHost } from "./types";

/** The seconds a zone is ahead of GMT at an absolute time; a NULL zone is GMT. */
export async function zoneOffset(
  host: CoreFoundationHost,
  tools: Bridge,
  zone: number,
  at: number,
) {
  if (!zone) return 0;
  const result = await host.send(zone, "secondsFromGMTForDate:", [await tools.date(at)]);
  return typeof result === "number" ? result | 0 : 0;
}
