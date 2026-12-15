import { Argument } from "../../objc/host";
import type { HostFiles } from "./host-files";

/** Free space stays below 2 GiB because older apps read it as a signed 32-bit number. */
const Volume = { Bytes: 16_000_000_000, FreeBytes: 2_000_000_000 } as const;

/** The device volume, and iCloud containers as on a device without an iCloud account. */
export function installVolume(files: HostFiles): void {
  const { host } = files;
  host.method("NSFileManager", false, "attributesOfFileSystemForPath:error:", async (_, args) => {
    const error = args(Argument.Second);
    if (!(await files.stat(host.utf8(args(Argument.First)), 0))) return files.failure(error);
    return host.property({
      NSFileSystemSize: Volume.Bytes,
      NSFileSystemFreeSize: Volume.FreeBytes,
    });
  });
  host.method("NSFileManager", false, "URLForUbiquityContainerIdentifier:", () => 0);
  host.method("NSFileManager", false, "ubiquityIdentityToken", () => 0);
}
