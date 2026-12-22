import type { FileStat } from "../../libc/file-metadata";
import { Mode } from "../../libc/files/constants";
import { Volume } from "../../libc/files/volume";
import type { HostFiles } from "./host-files";

const BLOCK_BYTES = 4096;
/** access(2) modes. */
const Access = { Execute: 1, Write: 2, Read: 4 } as const;
const VOLUME_FACTS = {
  NSURLVolumeTotalCapacityKey: Volume.Bytes,
  NSURLVolumeAvailableCapacityKey: Volume.FreeBytes,
  NSURLVolumeSupportsVolumeSizesKey: true,
  NSURLVolumeIsInternalKey: true,
  NSURLVolumeIsLocalKey: true,
  NSURLVolumeIsEjectableKey: false,
  NSURLVolumeIsRemovableKey: false,
  NSURLVolumeIsReadOnlyKey: false,
} as const;

/** The resource values of an item beyond its name, dates and size. */
export async function itemValues(
  files: HostFiles,
  path: string,
  stat: Required<FileStat>,
): Promise<Map<string, unknown>> {
  const allowed = (mode: number): Promise<boolean> =>
    files.pathCall(path, async (pointer) => (await files.invoke("_access", pointer, mode)) === 0);
  const directory = files.isDirectory(stat.mode);
  const type = directory
    ? "Directory"
    : (stat.mode & Mode.TypeMask) === Mode.Regular
      ? "Regular"
      : "Unknown";
  const values = new Map<string, unknown>([
    ["NSURLIsReadableKey", await allowed(Access.Read)],
    ["NSURLIsWritableKey", await allowed(Access.Write)],
    ["NSURLIsExecutableKey", await allowed(Access.Execute)],
    ["NSURLFileResourceTypeKey", `NSURLFileResourceType${type}`],
    ["NSURLLinkCountKey", stat.links],
    ["NSURLPreferredIOBlockSizeKey", BLOCK_BYTES],
    ["NSURLIsAliasFileKey", false],
    ["NSURLIsVolumeKey", false],
    ["NSURLIsUserImmutableKey", false],
    ["NSURLIsSystemImmutableKey", false],
    ["NSURLHasHiddenExtensionKey", false],
    ...Object.entries(VOLUME_FACTS),
  ]);
  if (directory) return values;
  const allocated = Math.ceil(stat.size / BLOCK_BYTES) * BLOCK_BYTES;
  values.set("NSURLTotalFileSizeKey", stat.size);
  values.set("NSURLFileAllocatedSizeKey", allocated);
  values.set("NSURLTotalFileAllocatedSizeKey", allocated);
  return values;
}
