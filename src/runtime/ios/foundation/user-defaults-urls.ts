import { Argument } from "../objc/host";
import type { PreferenceAccess } from "./preference-accessors";
import type { DefaultsHost } from "./user-defaults";

const DEFAULTS_CLASS = "NSUserDefaults";
const FILE_PROTOCOL = "file:";
const HOME_PREFIX = /^~\/?/u;

/**
 * URLs the way NSUserDefaults saves them: a file URL as its path, any other URL as the bytes of
 * its absolute string (iOS archives the object, which nothing outside the app reads).
 */
export function installDefaultsUrls(host: DefaultsHost, access: PreferenceAccess): void {
  host.method(DEFAULTS_CLASS, false, "setURL:forKey:", (self, args) => {
    const url = host.url(args(Argument.First));
    if (!url) return access.set(self, args(Argument.Second), undefined);
    const stored =
      url.protocol === FILE_PROTOCOL
        ? decodeURIComponent(url.pathname)
        : new TextEncoder().encode(url.href);
    return access.set(self, args(Argument.Second), stored);
  });
  host.method(DEFAULTS_CLASS, false, "URLForKey:", (self, args) => {
    const item = access.value(self, args(Argument.First));
    if (typeof item === "string") return host.makeURL(host.fileURL(item.replace(HOME_PREFIX, "/")));
    if (item instanceof Uint8Array) {
      const href = new TextDecoder().decode(item);
      return URL.canParse(href) ? host.makeURL(new URL(href)) : 0;
    }
    return 0;
  });
}
