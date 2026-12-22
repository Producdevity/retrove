import { basename, extname } from "node:path";
import { errorMessage } from "../domain/validation";
import { apiUsage, type ApiUsage } from "../runtime/ios/coverage/usage";
import type { MachOImage } from "../runtime/ios/macho/image";
import { parseMachO } from "../runtime/ios/macho/macho";
import type { ApiLists } from "./api-lists";
import { architectures, armExecutable } from "./architectures";
import type { FoundPackage } from "./discover";
import { detectEngines } from "./engines";
import { isEmbedded, libraryLabel, missingApis } from "./missing";
import { compareVersions, Status, type Game } from "./model";
import { openPackage, type GamePackage } from "./package";

const ARMV6 = "armv6";
type Metadata = Pick<Game, "name" | "bundleId" | "version" | "minimumOS">;
type Findings = Omit<Game, keyof Metadata | "path">;

function metadata(info: GamePackage["info"], path: string): Metadata {
  const text = (...keys: readonly string[]): string | undefined =>
    keys
      .map((key) => info[key])
      .find((value): value is string => typeof value === "string" && value.trim() !== "");
  const optional = {
    bundleId: text("CFBundleIdentifier"),
    version: text("CFBundleShortVersionString", "CFBundleVersion"),
    minimumOS: text("MinimumOSVersion"),
  };
  return {
    name:
      text("CFBundleDisplayName", "CFBundleName", "CFBundleExecutable") ??
      basename(path, extname(path)),
    ...(optional.bundleId === undefined ? {} : { bundleId: optional.bundleId }),
    ...(optional.version === undefined ? {} : { version: optional.version }),
    ...(optional.minimumOS === undefined ? {} : { minimumOS: optional.minimumOS }),
  };
}

/** The usage that import tables alone show, without following Objective-C metadata. */
function importsOnly(image: MachOImage): ApiUsage {
  return apiUsage({
    ...image,
    segments: image.segments.map((segment) => ({ ...segment, sections: [] })),
  });
}
interface ReadUsage {
  readonly usage: ApiUsage;
  /** Why the selectors are missing from `usage`. */
  readonly unread?: string;
}
function readUsage(image: MachOImage, encrypted: boolean): ReadUsage {
  if (encrypted)
    return {
      usage: importsOnly(image),
      unread: "The executable is still encrypted, so its selectors cannot be read",
    };
  try {
    return { usage: apiUsage(image) };
  } catch (error) {
    return {
      usage: importsOnly(image),
      unread: `Its Objective-C selectors cannot be read: ${errorMessage(error)}`,
    };
  }
}

function scanExecutable(lists: ApiLists, bytes: Uint8Array, files: readonly string[]): Findings {
  const built = architectures(bytes),
    names = built.map(({ name }) => name),
    arm = built.filter(({ is32BitArm }) => is32BitArm);
  const common = { architectures: names, notes: [] };
  if (!arm.length)
    return {
      ...common,
      status: Status.No32BitArm,
      reason: `It has no 32-bit ARM code, only ${names.join(", ") || "an empty architecture list"}`,
      selectorsRead: false,
      engines: detectEngines({ files }),
    };
  const { slice, encrypted } = armExecutable(bytes),
    image = parseMachO(slice),
    { usage, unread } = readUsage(image, encrypted),
    embedded = usage.libraries.filter(isEmbedded).map(libraryLabel);
  const findings = {
    ...common,
    selectorsRead: unread === undefined,
    engines: detectEngines({ files, usage, ...(unread === undefined ? { image } : {}) }),
    apis: missingApis(lists, usage),
  };
  const reasons = [
    ...(unread === undefined ? [] : [unread]),
    ...(embedded.length
      ? [`It loads libraries of its own, not scanned: ${embedded.join(", ")}`]
      : []),
  ];
  if (arm.every(({ name }) => name === ARMV6))
    return {
      ...findings,
      status: Status.Armv6Only,
      reason: ["It only has ARMv6 code; Retrove targets ARMv7", ...reasons].join(". "),
    };
  if (!reasons.length) return { ...findings, status: Status.Scanned };
  return {
    ...findings,
    status: encrypted ? Status.Encrypted : Status.Partial,
    reason: reasons.join(". "),
  };
}

/** Node reports damaged compressed data with an empty message and the details in the cause. */
function reasonOf(error: unknown): string {
  const message = errorMessage(error);
  if (message) return message;
  const cause = error instanceof Error && error.cause !== undefined ? reasonOf(error.cause) : "";
  return `Damaged data${cause ? `: ${cause}` : ""}`;
}
function unreadable(error: unknown): Findings {
  return {
    status: Status.Unreadable,
    reason: reasonOf(error),
    architectures: [],
    selectorsRead: false,
    engines: [],
    notes: [],
  };
}

/** Reads one game. A game that cannot be read is described, not thrown. */
export async function scanGame(lists: ApiLists, found: FoundPackage): Promise<Game> {
  const { path } = found;
  let game: GamePackage;
  try {
    game = await openPackage(found);
  } catch (error) {
    return { path, ...metadata({}, path), ...unreadable(error) };
  }
  const details = metadata(game.info, path),
    { minimumOS } = details,
    { ios } = lists.reference;
  const newer = minimumOS !== undefined && compareVersions(minimumOS, ios) > 0;
  const notes = [
    ...game.notes,
    ...(newer ? [`Needs iOS ${minimumOS}; Retrove provides iOS ${ios}`] : []),
  ];
  let findings: Findings;
  try {
    findings = scanExecutable(lists, await game.readExecutable(), game.files);
  } catch (error) {
    findings = { ...unreadable(error), engines: detectEngines({ files: game.files }) };
  }
  return { path, ...details, ...findings, notes };
}
