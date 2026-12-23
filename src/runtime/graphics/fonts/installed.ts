import { fontNames, type FontNames } from "../../ios/uikit/font-names";
import { fontMetrics, NO_METRICS } from "../core-graphics/font-metrics";
import { FontTrait, installedFace, type Face } from "../core-text/faces";
import { hasCharacters } from "./glyphs";

/** A font file the app declared, or registered while running. */
export interface FontFile {
  readonly bytes: Uint8Array;
  readonly path: string | undefined;
}
export interface InstalledFont extends FontFile {
  readonly face: Face;
  /** The family canvas text knows the font by. */
  readonly family: string;
  /** The names that find the font, in lower case. */
  readonly names: FontNames;
  readonly unload: () => void;
}
/** Makes a font usable by canvas text under `family`; calling the result takes it away again. */
export type LoadFace = (family: string, bytes: Uint8Array) => Promise<() => void>;

function fontSet(): FontFaceSet | undefined {
  if (typeof document !== "undefined") return document.fonts;
  const fonts: unknown = Reflect.get(globalThis, "fonts");
  return fonts instanceof FontFaceSet ? fonts : undefined;
}
export const loadFace: LoadFace = async (family, bytes) => {
  if (typeof FontFace === "undefined") return () => {};
  const face = new FontFace(family, new Uint8Array(bytes));
  await face.load();
  const fonts = fontSet();
  fonts?.add(face);
  return () => void fonts?.delete(face);
};

const lowerCase = (names: readonly string[]) => names.map((name) => name.toLowerCase());

/** The fonts of one app: those its Info.plist declares and those it registers. */
export class InstalledFonts {
  private readonly fonts: InstalledFont[] = [];
  /** Every font loaded for drawing, registered or not. */
  private readonly opened = new Set<InstalledFont>();
  private loading: Promise<void> | undefined;
  private loaded: boolean;
  private families = 0;
  private closed = false;
  constructor(
    private readonly declared: readonly string[] = [],
    private readonly read: (path: string) => Promise<FontFile | undefined> = async () => undefined,
    private readonly load: LoadFace = loadFace,
  ) {
    this.loaded = !declared.length;
  }
  /** Loads the declared fonts; undefined when they are there already. */
  ready(): Promise<void> | undefined {
    return this.loaded ? undefined : (this.loading ??= this.loadDeclared());
  }
  /** The font with this PostScript name, else this full name, else the regular face of this family. */
  find(name: string): InstalledFont | undefined {
    const wanted = name.toLowerCase();
    const having = (kind: keyof FontNames) =>
      this.fonts.filter((font) => font.names[kind].includes(wanted));
    const family = having("family"),
      styled = FontTrait.Bold | FontTrait.Italic;
    return (
      having("postScript")[0] ??
      having("full")[0] ??
      family.find((font) => !(font.face.traits & styled)) ??
      family[0]
    );
  }
  /** Whether this font is registered, which its PostScript name or its file tells. */
  has(font: InstalledFont): boolean {
    return this.fonts.some(
      (known) =>
        known === font ||
        (font.path !== undefined && known.path === font.path) ||
        known.names.postScript.some((name) => font.names.postScript.includes(name)),
    );
  }
  /** The font canvas text draws with this family, registered or not. */
  drawnAs(family: string): InstalledFont | undefined {
    return [...this.opened].find((font) => font.family === family);
  }
  at(path: string): InstalledFont | undefined {
    return this.fonts.find((font) => font.path === path);
  }
  all(): readonly InstalledFont[] {
    return this.fonts;
  }
  /** Runs `use` with the font a name finds, at once when the declared fonts are there. */
  withFont<T>(name: string, use: (font: InstalledFont | undefined) => T): T | Promise<T> {
    const loading = this.ready();
    return loading ? loading.then(() => use(this.find(name))) : use(this.find(name));
  }
  /**
   * Loads a font for drawing without letting names find it; undefined when it is not a font. One
   * without readable names or metrics is still good for drawing its glyphs.
   */
  async open({ bytes, path }: FontFile): Promise<InstalledFont | undefined> {
    const family = `retrove-guest-font-${this.families}`;
    const metrics = fontMetrics(bytes);
    if (!metrics && !hasCharacters(bytes)) return undefined;
    const { postScript, full, family: families } = fontNames(bytes);
    this.families++;
    let unload: () => void;
    try {
      unload = await this.load(family, bytes);
    } catch {
      // The browser reads the glyphs, so what it refuses cannot be drawn.
      return undefined;
    }
    const font: InstalledFont = {
      ...{ bytes, path, family, face: installedFace(family, bytes, metrics ?? NO_METRICS) },
      names: {
        postScript: lowerCase(postScript),
        full: lowerCase(full),
        family: lowerCase(families),
      },
      unload: () => {
        this.opened.delete(font);
        unload();
      },
    };
    this.opened.add(font);
    if (this.closed) font.unload();
    return font;
  }
  /** Lets the font be found by its names. */
  register(font: InstalledFont): void {
    if (!this.closed) this.fonts.push(font);
  }
  /** Stops names from finding the font, which stays loaded for what still draws with it. */
  forget(font: InstalledFont): void {
    const index = this.fonts.indexOf(font);
    if (index >= 0) this.fonts.splice(index, 1);
  }
  close(): void {
    this.closed = true;
    for (const font of [...this.opened]) font.unload();
    this.fonts.length = 0;
  }
  private async loadDeclared(): Promise<void> {
    for (const path of this.declared) {
      const file = await this.read(path);
      const font = file && (await this.open(file));
      if (font) this.register(font);
    }
    this.loaded = true;
  }
}
