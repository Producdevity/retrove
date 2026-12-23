import { parsePlist } from "../../../formats/plist/index";
import { BundleKey } from "../bundle";
import type { BundleFiles } from "../bundle-resources";
import { isDirectory } from "./install-url-paths";
import type { FoundationContext } from "./types";

const BUNDLE_CLASS = "NSBundle";
const MANAGER_CLASS = "NSFileManager";
const INFO_FILE = "Info.plist";
const TRAILING_SLASHES = /\/+$/u;
const LEADING_SLASHES = /^\/+/u;
export type InfoDictionary = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is InfoDictionary {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !(value instanceof Uint8Array)
  );
}

/** NSBundle instances: each is a directory of the guest file system, the main one being the app. */
export class BundleState {
  private readonly paths = new Map<number, string>();
  private readonly byPath = new Map<string, number>();
  private readonly infos = new Map<string, Promise<InfoDictionary>>();
  readonly mainPath: string;
  constructor(private readonly ctx: FoundationContext) {
    this.mainPath = `/${ctx.ipa.bundlePath}`;
  }
  /** The guest path for an instance; instances never initialised stand for the main bundle. */
  pathOf(self: number): string {
    return this.paths.get(self) ?? this.mainPath;
  }
  isMain(path: string): boolean {
    return path === this.mainPath;
  }
  register(instance: number, path: string): void {
    this.paths.set(instance, path);
    this.byPath.set(path, instance);
  }
  known(path: string): number | undefined {
    return this.byPath.get(path);
  }
  entries(): [string, number][] {
    return [...this.byPath];
  }
  /** The bundles whose path passes. */
  all(accepts: (path: string) => boolean): number[] {
    return this.entries().flatMap(([path, instance]) => (accepts(path) ? [instance] : []));
  }
  relative(path: string): string {
    return path.replace(LEADING_SLASHES, "");
  }
  trimmed(path: string): string {
    return path.length > 1 ? path.replace(TRAILING_SLASHES, "") : path;
  }
  /** The bundle's Info.plist; only the app's own bundle files are readable. */
  info(path: string): Promise<InfoDictionary> {
    const found = this.infos.get(path);
    if (found) return found;
    const loaded = this.readInfo(path);
    this.infos.set(path, loaded);
    return loaded;
  }
  private async readInfo(path: string): Promise<InfoDictionary> {
    if (this.isMain(path)) return this.ctx.ipa.info;
    const file = this.relative(`${path}/${INFO_FILE}`);
    if (!this.ctx.ipa.has(file)) return {};
    const parsed: unknown = parsePlist(await this.ctx.ipa.read(file));
    return isRecord(parsed) ? parsed : {};
  }
  async infoString(path: string, key: string): Promise<string | undefined> {
    const value = (await this.info(path))[key];
    return typeof value === "string" ? value : undefined;
  }
  async developmentRegion(path: string): Promise<string | undefined> {
    return this.infoString(path, BundleKey.DevelopmentRegion);
  }
  private async manager(): Promise<number> {
    const result = await this.ctx.send(this.ctx.h.classPointer(MANAGER_CLASS), "defaultManager");
    return typeof result === "number" ? result : 0;
  }
  files(): BundleFiles {
    const { ctx } = this;
    return {
      file: (path) => ctx.ipa.has(this.relative(path)),
      exists: async (path) =>
        Boolean(await ctx.send(await this.manager(), "fileExistsAtPath:", [ctx.string(path)])),
      list: async (path) => {
        const names = await ctx.send(await this.manager(), "contentsOfDirectoryAtPath:error:", [
          ctx.string(path),
          0,
        ]);
        return typeof names === "number" && names
          ? ctx.items(names).map((name) => ctx.text(name))
          : undefined;
      },
    };
  }
  isDirectory(path: string): Promise<boolean> {
    return isDirectory(this.ctx, this.ctx.string(path));
  }
}
export { BUNDLE_CLASS };
