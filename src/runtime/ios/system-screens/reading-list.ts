import { Argument } from "../objc/host";
import type { ServiceHost } from "../services/host";

const LIST = "SSReadingList";
const WEB = new Set(["http", "https"]);
/** SSReadingListErrorURLSchemeNotAllowed. */
const SCHEME_NOT_ALLOWED = 1;

/** Safari's reading list, which a device can withhold: then there is no default list. */
export function installReadingList(host: ServiceHost): void {
  host.hostClass(LIST, "NSObject");
  const supports = async (url: number): Promise<boolean> => {
    const scheme = url ? Number(await host.send(url, "scheme")) : 0;
    return scheme !== 0 && WEB.has(host.text(scheme).toLowerCase());
  };
  host.method(LIST, true, "defaultReadingList", () => 0);
  host.method(LIST, true, "supportsURL:", async (_self, args) =>
    Number(await supports(args(Argument.First))),
  );
  host.method(
    LIST,
    false,
    "addReadingListItemWithURL:title:previewText:error:",
    async (_self, args) => {
      const output = args(Argument.Fourth),
        code = (await supports(args(Argument.First))) ? 0 : SCHEME_NOT_ALLOWED;
      if (output) host.write(output, host.error(code, "SSReadingListErrorDomain"));
      return 0;
    },
  );
}
