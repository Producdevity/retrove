import { after } from "../../libc/files/eventually";
import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";

const HEX = 16;
const RECOVERY_ATTEMPTER = "NSRecoveryAttempter";
const DECIMAL_SEPARATOR = "kCFLocaleDecimalSeparatorKey";

export function installComposed(ctx: FoundationContext): void {
  const { method, send } = ctx;
  const sent = async (receiver: number, selector: string, args?: number[]): Promise<number> => {
    const value = await send(receiver, selector, args);
    return typeof value === "number" ? value : 0;
  };
  const cls = (name: string): number => ctx.h.classPointer(name);
  method("NSError", false, "recoveryAttempter", async (self) =>
    send(await sent(self, "userInfo"), "objectForKey:", [ctx.string(RECOVERY_ATTEMPTER)]),
  );
  method("NSHTTPCookieStorage", false, "sortedCookiesUsingDescriptors:", async (self, args) => {
    const order = args(Argument.First);
    return send(await sent(self, "cookies"), "sortedArrayUsingDescriptors:", [order]);
  });
  method("NSCharacterSet", true, "characterSetWithContentsOfFile:", async (self, args) => {
    const file = args(Argument.First);
    const bitmap = await sent(cls("NSData"), "dataWithContentsOfFile:", [file]);
    return bitmap ? send(self, "characterSetWithBitmapRepresentation:", [bitmap]) : 0;
  });
  method("NSNumber", false, "descriptionWithLocale:", async (self, args) => {
    const locale = args(Argument.First),
      plain = await sent(self, "description");
    const mark = locale && (await sent(locale, "objectForKey:", [ctx.string(DECIMAL_SEPARATOR)]));
    return mark ? ctx.string(ctx.text(plain).replace(".", ctx.text(mark))) : plain;
  });
  for (const selector of ["descriptionWithLocale:", "descriptionWithLocale:indent:"])
    method("NSOrderedSet", false, selector, (self) =>
      after(ctx.h.objectDescription(self), ctx.string),
    );
  for (const selector of ["description", "debugDescription"])
    method("NSProxy", false, selector, (self) =>
      ctx.string(`<${ctx.identify(self).name}: 0x${self.toString(HEX)}>`),
    );
  // The hint only makes a later sort faster, so an empty one is always right.
  method("NSArray", false, "sortedArrayHint", () => send(cls("NSData"), "data"));
  method("NSRunLoop", false, "acceptInputForMode:beforeDate:", async (self, args) => {
    await send(self, "runMode:beforeDate:", [args(Argument.First), args(Argument.Second)]);
  });
  method("NSURLRequest", true, "supportsSecureCoding", () => 1);
  method("NSURL", true, "resourceValuesForKeys:fromBookmarkData:", async (self, args) => {
    const [keys, bookmark] = [args(Argument.First), args(Argument.Second)];
    const resolve = "URLByResolvingBookmarkData:options:relativeToURL:bookmarkDataIsStale:error:";
    const url = await sent(self, resolve, [bookmark, 0, 0, 0, 0]);
    return url ? send(url, "resourceValuesForKeys:error:", [keys, 0]) : 0;
  });
  method("NSFileManager", false, "changeFileAttributes:atPath:", (self, args) =>
    send(self, "setAttributes:ofItemAtPath:error:", [
      args(Argument.First),
      args(Argument.Second),
      0,
    ]),
  );
  const mounted = "mountedVolumeURLsIncludingResourceValuesForKeys:options:";
  method("NSFileManager", false, mounted, async () => {
    const root = await sent(cls("NSURL"), "fileURLWithPath:isDirectory:", [ctx.string("/"), 1]);
    return ctx.autorelease(ctx.array([root]));
  });
  method("NSAutoreleasePool", true, "addObject:", async (_, args) => {
    await send(args(Argument.First), "autorelease");
  });
  method("NSAutoreleasePool", false, "addObject:", async (_, args) => {
    await send(args(Argument.First), "autorelease");
  });
}
