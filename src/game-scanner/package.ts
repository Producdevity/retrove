import { openAsBlob } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, join, sep } from "node:path";
import { isRecord } from "../domain/validation";
import { openIPA, parsePlist } from "../runtime/ios/package/ipa";
import { PackageKind, type FoundPackage } from "./discover";

/** An app's metadata and files, with its executable read only on request. */
export interface GamePackage {
  readonly info: Readonly<Record<string, unknown>>;
  /** Paths inside the app bundle. */
  readonly files: readonly string[];
  readonly notes: readonly string[];
  readonly readExecutable: () => Promise<Uint8Array>;
}

async function openArchive(path: string): Promise<GamePackage> {
  const notes: string[] = [];
  const ipa = await openIPA(await openAsBlob(path), (level, _area, message) => {
    if (level === "warn") notes.push(message);
  });
  const prefix = `${ipa.bundlePath}/`;
  return {
    info: ipa.info,
    files: [...ipa.entries.keys()]
      .filter((entry) => entry.startsWith(prefix))
      .map((entry) => entry.slice(prefix.length)),
    notes,
    readExecutable: () => ipa.readExecutable(),
  };
}

async function openFolder(path: string): Promise<GamePackage> {
  const info: unknown = parsePlist(await readFile(join(path, "Info.plist")));
  if (!isRecord(info)) throw new Error("Info.plist is not a dictionary");
  const executable = info["CFBundleExecutable"];
  if (typeof executable !== "string" || !executable || basename(executable) !== executable)
    throw new Error("Invalid CFBundleExecutable in Info.plist");
  return {
    info,
    files: (await readdir(path, { recursive: true })).map((file) => file.split(sep).join("/")),
    notes: [],
    readExecutable: () => readFile(join(path, executable)),
  };
}

export function openPackage({ path, kind }: FoundPackage): Promise<GamePackage> {
  return kind === PackageKind.Ipa ? openArchive(path) : openFolder(path);
}
