import { selfNamed, type FrameworkExports, type FrameworkHost } from "../frameworks/framework";
import { floatBits } from "../abi/scalars";
import { installAttachments } from "./attachments";
import { Containers } from "./containers";
import { installDrawingMethods } from "./drawing-methods";
import { exclusionEdges, type Exclusion } from "./exclusions";
import { installGeometryMethods } from "./geometry-methods";
import { installGlyphMethods } from "./glyph-methods";
import { Class, textKitHost } from "./host";
import { Links } from "./links";
import { Managers } from "./managers";
import { Storages, StorageNotification } from "./storage";
import { installTextTabs } from "./tabs";

/** NSLayoutManager settings that only store what they are given. */
const SETTINGS = [
  ["allowsNonContiguousLayout", "setAllowsNonContiguousLayout:", 0],
  ["showsControlCharacters", "setShowsControlCharacters:", 0],
  ["showsInvisibleCharacters", "setShowsInvisibleCharacters:", 0],
  ["usesFontLeading", "setUsesFontLeading:", 1],
  ["hyphenationFactor", "setHyphenationFactor:", floatBits(0)],
] as const;

/** TextKit: text storages, layout managers, containers, attachments and tabs. */
export function install(framework: FrameworkHost): FrameworkExports {
  const host = textKitHost(framework),
    items = framework.foundation.input.items;
  installTextTabs(host, items);
  installAttachments(host);
  const links = new Links(host);
  const shapes = async (array: number): Promise<Exclusion[]> => {
    const found: Exclusion[] = [];
    for (const path of items(array)) {
      const segments = host
        .graphics()
        ?.pathSegments(Number(await host.service.send(path, "CGPath")));
      if (segments) found.push(exclusionEdges(segments));
    }
    return found;
  };
  const managers = new Managers(host, links, new Containers(host, links, shapes));
  new Storages(host, links);
  installGlyphMethods(managers);
  installGeometryMethods(managers);
  installDrawingMethods(managers);
  for (const [getter, setter, initial] of SETTINGS) managers.setting(getter, setter, initial);
  // The whole text is always laid out at once.
  host.method(Class.Manager, "hasNonContiguousLayout", () => 0);
  return {
    strings: new Map([
      ...selfNamed(Object.values(StorageNotification).join(" ")),
      ["_NSTabColumnTerminatorsAttributeName", "NSTabColumnTerminatorsAttributeName"],
    ]),
  };
}
