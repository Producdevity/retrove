import type { NibHost } from "./host";

const INFO_FILE = "Info.plist";
const LOCALIZATIONS = ["", "Base.lproj/", "en.lproj/"];
const Key = {
  Entry: "UIStoryboardDesignatedEntryPointIdentifier",
  Names: "UIViewControllerIdentifiersToNibNames",
} as const;
const NO_NAMES: ReadonlyMap<string, string> = new Map();

/** A compiled storyboard directory: its initial controller and the nib file of each identifier. */
export interface StoryboardIndex {
  readonly directory: string;
  /** The identifier of the initial view controller, when the storyboard has one. */
  readonly entry: string | undefined;
  readonly nibs: ReadonlyMap<string, string>;
}

function dictionary(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return Object.fromEntries(Object.entries(value));
}

function names(value: unknown): ReadonlyMap<string, string> {
  const entries = dictionary(value);
  if (!entries) return NO_NAMES;
  return new Map(
    Object.entries(entries).flatMap(([key, nib]) => (typeof nib === "string" ? [[key, nib]] : [])),
  );
}

export async function findStoryboard(
  host: Pick<NibHost, "ipa" | "parse">,
  name: string,
  prefix: string,
): Promise<StoryboardIndex | undefined> {
  if (!name || name.includes("..") || name.includes("/")) return undefined;
  for (const localization of LOCALIZATIONS) {
    const directory = `${prefix}/${localization}${name}.storyboardc`;
    const info = `${directory}/${INFO_FILE}`;
    if (!host.ipa.has(info)) continue;
    const plist = dictionary(host.parse(await host.ipa.read(info)));
    const entry = plist?.[Key.Entry];
    return {
      directory,
      entry: typeof entry === "string" && entry ? entry : undefined,
      nibs: names(plist?.[Key.Names]),
    };
  }
  return undefined;
}
