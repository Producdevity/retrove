import type { MediaHost } from "../../media/objects/media-host";
import { numberIn, textEntries } from "../../media/objects/media-host";

/** The values of a settings dictionary by the text of their keys. */
export interface Settings {
  has(key: string): boolean;
  number(key: string): number | undefined;
  /** A BOOL, false when it is missing. */
  flag(key: string): boolean;
  text(key: string): string | undefined;
  object(key: string): number;
}
export function readSettings(host: MediaHost, dictionary: number): Settings {
  const entries = textEntries(host, dictionary);
  const number = (key: string): number | undefined => {
    const value = numberIn(host, entries.get(key));
    return value === undefined ? undefined : Number(value);
  };
  return {
    has: (key) => entries.has(key),
    number,
    flag: (key) => !!number(key),
    text: (key) => {
      const value = entries.get(key);
      return value && host.isKind(value, "NSString") ? host.text(value) : undefined;
    },
    object: (key) => entries.get(key) ?? 0,
  };
}
