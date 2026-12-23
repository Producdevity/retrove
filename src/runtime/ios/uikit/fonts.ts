import { floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { InstalledFonts, type FontFile } from "../../graphics/fonts/installed";
import { installFontExtras } from "./font-extras";
import { UIKitClass, type UIKitHost } from "./host";
import { catalogFont } from "./font-catalog";
import { FontDescriptors } from "./font-descriptors";
import { systemFace, type Face } from "../../graphics/core-text/faces";
import type { AttributedHost } from "./text/attributed-host";

export const SYSTEM_FONT_SIZE = 17;
const LABEL_FONT_SIZE = 17;
const BUTTON_FONT_SIZE = 18;
const STANDARD_FONT_SIZE = 14;
const SMALL_FONT_SIZE = 12;
const FONT_READ_LIMIT = 16_777_216;
const FONT_LINE_HEIGHT = 1.2;
export interface Font {
  readonly family: string;
  readonly name: string;
  readonly size: number;
  readonly weight: string;
  readonly style: string;
}
export const defaultFont: Font = {
  family: "sans-serif",
  name: "Helvetica",
  size: SYSTEM_FONT_SIZE,
  weight: "normal",
  style: "normal",
};
export function canvasFont(font: Font): string {
  return `${font.style} ${font.weight} ${font.size}px ${font.family}`;
}
export function fontLineHeight(font: Font): number {
  return font.size * FONT_LINE_HEIGHT;
}
/** The font files the Info.plist names, relative to the bundle. */
function declaredFonts(info: UIKitHost["ipa"]["info"]): string[] {
  const declared: unknown = info.UIAppFonts;
  if (!Array.isArray(declared)) return [];
  return declared.filter(
    (path: unknown): path is string =>
      typeof path === "string" && !path.startsWith("/") && !path.split("/").includes(".."),
  );
}
/** A declared font; like iOS, a name without a file is passed over. */
async function bundledFont(ipa: UIKitHost["ipa"], path: string): Promise<FontFile | undefined> {
  const entry = `${ipa.bundlePath}/${path}`;
  if (!ipa.has(entry)) return undefined;
  return { bytes: await ipa.read(entry, { maxBytes: FONT_READ_LIMIT }), path };
}
export type FontHost = UIKitHost & Pick<AttributedHost, "loadClass" | "withWords">;
/** A face of CoreText as UIKit draws it. */
export const faceFont = ({ postScript, canvas }: Face, size: number): Font => ({
  ...{ name: postScript, size },
  ...canvas,
});
export class Fonts {
  private readonly objects = new Map<number, Font>();
  /** The fonts the app brought, which CoreGraphics and CoreText find too. */
  readonly installed: InstalledFonts;
  private readonly classPointer: number;
  /** The font behind a CTFont, which apps may pass for a UIFont. */
  coreText: ((pointer: number) => Font | undefined) | undefined;
  readonly descriptors: FontDescriptors;
  constructor(private readonly host: FontHost) {
    this.installed = new InstalledFonts(declaredFonts(host.ipa.info), (path) =>
      bundledFont(host.ipa, path),
    );
    this.classPointer = host.hostClass(UIKitClass.Font, UIKitClass.Object);
    this.descriptors = new FontDescriptors(host, this);
  }
  get(pointer: number): Font {
    if (!pointer) return defaultFont;
    const font = this.objects.get(pointer) ?? this.coreText?.(pointer);
    if (!font) throw new Error("UIFont has not been initialized.");
    return font;
  }
  create(font: Font): number {
    if (!Number.isFinite(font.size) || font.size <= 0) throw new Error("Invalid font size.");
    const pointer = this.host.alloc(this.classPointer);
    this.objects.set(pointer, font);
    return this.host.autorelease(pointer);
  }
  has(pointer: number): boolean {
    return this.objects.has(pointer);
  }
  async named(name: string, size: number): Promise<number> {
    const font = await this.resolve(name, size);
    return font ? this.create(font) : 0;
  }
  /** The font a PostScript or bundled font name stands for, if there is one. */
  async resolve(name: string, size: number): Promise<Font | undefined> {
    await this.installed.ready();
    const installed = this.installed.find(name);
    if (installed) {
      const { face, family } = installed;
      return { ...defaultFont, name: face.postScript || name, family, size };
    }
    if (
      /^(Helvetica(?:Neue)?|Arial|Courier|TimesNewRoman)(?:-(Bold|Italic|BoldItalic))?$/.test(name)
    ) {
      return {
        ...defaultFont,
        name,
        size,
        family: name.startsWith("Courier")
          ? "monospace"
          : name.startsWith("Times")
            ? "serif"
            : "sans-serif",
        weight: name.includes("Bold") ? "bold" : "normal",
        style: name.includes("Italic") ? "italic" : "normal",
      };
    }
    const face = systemFace(name);
    return face ? faceFont(face, size) : catalogFont(name, size);
  }
  /** The system font of a text style. */
  preferred(size = defaultFont.size, bold = false): number {
    return this.create({ ...defaultFont, size, weight: bold ? "bold" : "normal" });
  }
  /** The family of the app's own or the system's font with this name. */
  familyOf(name: string): string | undefined {
    return (this.installed.find(name)?.face ?? systemFace(name))?.family;
  }
  install(): void {
    const host = this.host;
    host.method(UIKitClass.Font, true, "fontWithName:size:", (_self, args) =>
      args(Argument.First)
        ? this.named(host.text(args(Argument.First)), floatFromBits(args(Argument.Second)))
        : 0,
    );
    for (const [selector, weight, style] of [
      ["systemFontOfSize:", "normal", "normal"],
      ["boldSystemFontOfSize:", "bold", "normal"],
      ["italicSystemFontOfSize:", "normal", "italic"],
    ] as const) {
      host.method(UIKitClass.Font, true, selector, (_self, args) =>
        this.create({ ...defaultFont, size: floatFromBits(args(Argument.First)), weight, style }),
      );
    }
    host.method(UIKitClass.Font, true, "labelFontSize", () => floatBits(LABEL_FONT_SIZE));
    host.method(UIKitClass.Font, true, "buttonFontSize", () => floatBits(BUTTON_FONT_SIZE));
    host.method(UIKitClass.Font, true, "systemFontSize", () => floatBits(STANDARD_FONT_SIZE));
    host.method(UIKitClass.Font, true, "smallSystemFontSize", () => floatBits(SMALL_FONT_SIZE));
    host.method(UIKitClass.Font, false, "fontWithSize:", (self, args) =>
      this.create({ ...this.get(self), size: floatFromBits(args(Argument.First)) }),
    );
    host.method(UIKitClass.Font, false, "pointSize", (self) => floatBits(this.get(self).size));
    host.method(UIKitClass.Font, false, "lineHeight", (self) =>
      floatBits(fontLineHeight(this.get(self))),
    );
    host.method(UIKitClass.Font, false, "fontName", (self) => host.string(this.get(self).name));
    host.method(UIKitClass.Font, false, "dealloc", (self) => {
      this.objects.delete(self);
      host.destroy(self);
    });
    installFontExtras(host, this);
  }
  close(): void {
    this.installed.close();
    this.objects.clear();
  }
}
