import type { FoundationHost } from "./objc/host";
export const IOSPlatform = {
  Name: "iPhone OS",
  Version: "7.1",
  Build: "11D167",
  CoreFoundationVersion: 847.24,
  FoundationVersion: 1047.25,
  Model: "iPhone5,1",
  Board: "N41AP",
  NodeName: "localhost",
  KernelName: "Darwin",
  KernelRelease: "14.0.0",
  KernelVersion: "Retrove iOS compatibility runtime",
} as const;
/** The guest process as libc and NSProcessInfo both report it. */
export const GuestProcess = {
  Identifier: 1,
  Environment: { HOME: "/", TMPDIR: "/tmp/", LANG: "C" },
} as const;
export function installPlatformVersions(host: Pick<FoundationHost, "method" | "string">): void {
  host.method("UIDevice", false, "systemName", () => host.string(IOSPlatform.Name));
  host.method("UIDevice", false, "systemVersion", () => host.string(IOSPlatform.Version));
  host.method("NSProcessInfo", false, "operatingSystemVersionString", () =>
    host.string(IOSPlatform.Name + " " + IOSPlatform.Version),
  );
}
