import type { UncertainMethod } from "../runtime/ios/coverage/class-hierarchy";
import type { Detection } from "./engines";

export const Status = {
  /** Everything its executable refers to was read. */
  Scanned: "scanned",
  /** Some of what it refers to could not be read; the reason says what. */
  Partial: "partial",
  Encrypted: "encrypted",
  Armv6Only: "armv6-only",
  No32BitArm: "no-32-bit-arm",
  Unreadable: "unreadable",
  Duplicate: "duplicate",
} as const;
export type Status = (typeof Status)[keyof typeof Status];

export const MissingKind = {
  Class: "class",
  Selector: "selector",
  Function: "function",
  Constant: "constant",
  /** Imported, but in neither the iOS API list nor Retrove's; a function or data. */
  Unlisted: "unlisted symbol",
} as const;
export type MissingKind = (typeof MissingKind)[keyof typeof MissingKind];

/** One API a game refers to that Retrove does not have. */
export interface MissingItem {
  readonly kind: MissingKind;
  readonly name: string;
  /** The framework, or the library for an unlisted symbol. */
  readonly framework: string;
  /** For a selector, the classes that declare it, likeliest first. Machine code names none. */
  readonly classes?: readonly string[];
}
export interface GameApis {
  readonly required: readonly MissingItem[];
  /** Weakly linked, so the game checks for them at run time. */
  readonly optional: readonly MissingItem[];
  /** Selectors some Retrove class has, but not every class the game may send them to. */
  readonly uncertain: readonly UncertainMethod[];
  /** Missing selectors no public class declares: private API or the game's own calls. */
  readonly unidentified: readonly string[];
}
export interface Game {
  readonly path: string;
  readonly status: Status;
  /** Why the game was not fully scanned or not counted. */
  readonly reason?: string;
  readonly name: string;
  readonly bundleId?: string;
  readonly version?: string;
  readonly minimumOS?: string;
  readonly architectures: readonly string[];
  /** False when the selectors could not be read, so their absence means nothing. */
  readonly selectorsRead: boolean;
  readonly engines: readonly Detection[];
  readonly notes: readonly string[];
  readonly apis?: GameApis;
}

const COUNTED: ReadonlySet<Status> = new Set([Status.Scanned, Status.Partial, Status.Encrypted]);
/** Whether the game's missing APIs count towards the ranking. */
export function counted(game: Game): game is Game & { readonly apis: GameApis } {
  return COUNTED.has(game.status) && game.apis !== undefined;
}
/** Orders dotted version numbers; a missing part counts as zero. */
export function compareVersions(left: string, right: string): number {
  const parts = (version: string) =>
    version.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const [first, second] = [parts(left), parts(right)];
  for (let index = 0; index < Math.max(first.length, second.length); index++) {
    const difference = (first[index] ?? 0) - (second[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}
