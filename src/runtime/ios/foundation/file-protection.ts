import type { HostFiles } from "./files/host-files";

export const PROTECTION_KEY = "NSFileProtectionKey";
export const FileProtection = {
  None: "NSFileProtectionNone",
  Complete: "NSFileProtectionComplete",
  UnlessOpen: "NSFileProtectionCompleteUnlessOpen",
  UntilFirstUserAuthentication: "NSFileProtectionCompleteUntilFirstUserAuthentication",
} as const;
/** What iOS 7 gives files an app creates without asking for a class. */
export const DEFAULT_PROTECTION = FileProtection.UntilFirstUserAuthentication;
/** NSDataWritingOptions that choose a protection class. */
const Writing = {
  Mask: 0xf000_0000,
  None: 0x1000_0000,
  Complete: 0x2000_0000,
  UnlessOpen: 0x3000_0000,
  UntilFirstUserAuthentication: 0x4000_0000,
} as const;
const WRITING_OPTIONS: ReadonlyMap<number, string> = new Map([
  [Writing.None, FileProtection.None],
  [Writing.Complete, FileProtection.Complete],
  [Writing.UnlessOpen, FileProtection.UnlessOpen],
  [Writing.UntilFirstUserAuthentication, FileProtection.UntilFirstUserAuthentication],
]);

export const isProtection = (value: string): boolean =>
  Object.values<string>(FileProtection).includes(value);

/** Records the class an NSDataWritingFileProtection option asks for; the browser never locks files. */
export async function protectWritten(
  files: HostFiles,
  path: number,
  options: number,
): Promise<number> {
  const protection = WRITING_OPTIONS.get((options & Writing.Mask) >>> 0);
  if (!protection) return 0;
  return files.host.sys.setMetadata(files.host.text(path), { protection });
}
