import type { MovieHost } from "./movie-state";

/** Posts a notification of a movie player, with objects by name in its user information. */
export async function postMovie(
  host: MovieHost,
  notification: string,
  self: number,
  information: Readonly<Record<string, unknown>> = {},
): Promise<void> {
  const entries = Object.entries(information);
  let info: unknown = 0;
  if (entries.length) {
    info = await host.send(host.names.get("NSMutableDictionary"), "dictionary");
    for (const [key, value] of entries)
      await host.send(info, "setObject:forKey:", [value, host.string(key)]);
  }
  const center = await host.send(host.names.get("NSNotificationCenter"), "defaultCenter");
  await host.send(center, "postNotificationName:object:userInfo:", [
    host.string(notification),
    self,
    info,
  ]);
}
