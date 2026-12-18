import { Argument } from "../../objc/host";
import { GuestProcess, IOSPlatform } from "../../platform";
import {
  HEX_RADIX,
  MILLISECONDS_PER_SECOND,
  PHYSICAL_MEMORY_BYTES,
  PROCESSOR_COUNT,
} from "./constants";
import type { FoundationContext } from "./types";

const CLASS = "NSProcessInfo";
/** NSMACHOperatingSystem, the only value iOS reports. */
const MACH_OPERATING_SYSTEM = 5;
const APP_SUFFIX = /\.app$/u;
const MACH_OPERATING_SYSTEM_NAME = "NSMACHOperatingSystem";

export function installProcessInfo(ctx: FoundationContext): void {
  const { method, h, string, ipa } = ctx;
  ctx.hostClass(CLASS, "NSObject");
  method(CLASS, true, "processInfo", h.singleton(CLASS));
  method(CLASS, false, "globallyUniqueString", () =>
    string(`${crypto.randomUUID().toUpperCase()}-1-${Date.now().toString(HEX_RADIX)}`),
  );
  method(CLASS, false, "physicalMemory", () => PHYSICAL_MEMORY_BYTES);
  for (const name of ["processorCount", "activeProcessorCount"])
    method(CLASS, false, name, () => PROCESSOR_COUNT);
  method(CLASS, false, "systemUptime", () => {
    h.bits.setFloat64(0, performance.now() / MILLISECONDS_PER_SECOND, true);
    return h.bits.getBigUint64(0, true);
  });
  method(CLASS, false, "environment", () => h.property(GuestProcess.Environment));
  const executable = ipa.info["CFBundleExecutable"];
  let name =
    typeof executable === "string"
      ? executable
      : (ipa.bundlePath.split("/").at(-1) ?? "").replace(APP_SUFFIX, "");
  method(CLASS, false, "processName", () => string(name));
  method(CLASS, false, "setProcessName:", (_, args) => {
    if (args(Argument.First)) name = ctx.text(args(Argument.First));
  });
  method(CLASS, false, "processIdentifier", () => GuestProcess.Identifier);
  method(CLASS, false, "arguments", () =>
    ctx.autorelease(ctx.array(ipa.executablePath ? [string(`/${ipa.executablePath}`)] : [])),
  );
  method(CLASS, false, "hostName", () => string(IOSPlatform.NodeName));
  method(CLASS, false, "operatingSystem", () => MACH_OPERATING_SYSTEM);
  method(CLASS, false, "operatingSystemName", () => string(MACH_OPERATING_SYSTEM_NAME));
  installActivities(ctx);
}

/** Activity assertions only matter to a device that sleeps; the token is an opaque object. */
function installActivities(ctx: FoundationContext): void {
  const { method, h } = ctx;
  method(CLASS, false, "beginActivityWithOptions:reason:", () =>
    ctx.autorelease(ctx.alloc(h.classPointer("NSObject"))),
  );
  method(CLASS, false, "endActivity:", () => undefined);
  method(CLASS, false, "performActivityWithOptions:reason:usingBlock:", (_, args) =>
    ctx.callBlock(args(Argument.Third), []),
  );
}
