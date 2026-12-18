import { Argument } from "../../objc/host";
import { doubleBits, doubleFromBits } from "../../abi/scalars";
import { setterName } from "../../objc/instance-values";
import type { FoundationContext } from "./types";

const WEB_VIEW = "UIWebView";
/** UIWebPaginationMode, UIWebPaginationBreakingMode and the iPhone defaults of the page settings. */
const FLAGS = { keyboardDisplayRequiresUserAction: 1, suppressesIncrementalRendering: 0 } as const;
const WORDS = { paginationMode: 0, paginationBreakingMode: 0 } as const;
const DOUBLES = ["pageLength", "gapBetweenPages"] as const;
const SINGLE_PAGE = 1;

/** Page settings that are stored and read back; the page itself is not paginated. */
export function installWebViewExtras(
  { method, send, h, retain }: FoundationContext,
  reload: (self: number) => void,
): void {
  const values = new Map<number, Map<string, number>>();
  const slot = (self: number) => {
    let map = values.get(self);
    if (!map) values.set(self, (map = new Map<string, number>()));
    return map;
  };
  for (const [name, initial] of Object.entries({ ...FLAGS, ...WORDS })) {
    method(WEB_VIEW, false, name, (self) => slot(self).get(name) ?? initial);
    method(WEB_VIEW, false, setterName(name), (self, args) => {
      slot(self).set(
        name,
        name in FLAGS ? Number(Boolean(args(Argument.First))) : args(Argument.First),
      );
    });
  }
  for (const name of DOUBLES) {
    method(WEB_VIEW, false, name, (self) => doubleBits(slot(self).get(name) ?? 0));
    method(WEB_VIEW, false, setterName(name), (self, args) => {
      slot(self).set(name, doubleFromBits(args(Argument.First), args(Argument.Second)));
    });
  }
  method(WEB_VIEW, false, "pageCount", () => SINGLE_PAGE);
  method(WEB_VIEW, false, "reload", (self) => reload(self));
  method(WEB_VIEW, false, "scrollView", async (self) => {
    const map = slot(self);
    let scroller = map.get("scrollView") ?? 0;
    if (!scroller) {
      scroller = retain(Number(await send(h.classPointer("UIScrollView"), "new")));
      map.set("scrollView", scroller);
      await send(self, "addSubview:", [scroller]);
      await send(scroller, "setUserInteractionEnabled:", [0]);
    }
    return scroller;
  });
}
