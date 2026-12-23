import { systemFaces, type Face } from "../../graphics/core-text/faces";
import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import { familyOfName, isBold, isItalic } from "./font-catalog";
import { installFontBridge, installFontDescriptorMethods } from "./font-descriptor-methods";
import {
  DescriptorKey,
  FONT_DESCRIPTOR,
  IDENTITY_TRANSFORM,
  SYMBOLIC_TRAIT,
  SymbolicTrait,
  TEXT_STYLES,
} from "./font-attributes";
import { matchFaces, styleName, type WantedFace } from "./font-matching";
import { defaultFont, faceFont, type Font, type Fonts, type FontHost } from "./fonts";
import { objectResult } from "./host";

/** The c and d of a CGAffineTransform. */
const Transform = { Skew: 2, ScaleY: 3 } as const;

/** Attribute objects by key. */
export type FontAttributes = ReadonlyMap<string, number>;
export interface Descriptor extends WantedFace {
  readonly values: FontAttributes;
  readonly size: number;
  readonly traits: number;
  readonly textStyle?: string | undefined;
  readonly matrix: readonly number[];
  readonly opened?: Face | undefined;
}
const NOTHING: Descriptor = {
  ...{ values: new Map(), size: 0, traits: 0 },
  matrix: IDENTITY_TRANSFORM,
};

/** UIFontDescriptor objects, which CoreText takes for CTFontDescriptors: attributes that choose a font. */
export class FontDescriptors {
  /** Font files opened without registering them, by the text of their Opened attribute. */
  readonly opened = new Map<string, Face>();
  readonly #descriptors = new Map<number, Descriptor>();
  readonly #class: number;
  constructor(
    readonly host: FontHost,
    readonly fonts: Fonts,
  ) {
    this.#class = host.hostClass(FONT_DESCRIPTOR, "NSObject");
    installFontDescriptorMethods(host, this);
    installFontBridge(host, fonts, this);
  }
  has(pointer: number): boolean {
    return this.#descriptors.has(pointer);
  }
  get(self: number): Descriptor {
    return this.#descriptors.get(self) ?? NOTHING;
  }
  /** Gives an object its attributes, which it retains. */
  async assign(self: number, values: FontAttributes): Promise<number> {
    for (const value of values.values()) this.host.retain(value);
    await this.forget(self);
    this.#descriptors.set(self, NOTHING);
    this.#descriptors.set(self, await this.#read(values));
    return self;
  }
  async forget(self: number): Promise<void> {
    const values = this.#descriptors.get(self)?.values ?? new Map<string, number>();
    this.#descriptors.delete(self);
    for (const value of values.values()) await this.host.release(value);
  }
  /** An autoreleased descriptor. */
  async make(values: FontAttributes): Promise<number> {
    const { host } = this;
    return host.autorelease(await this.assign(host.alloc(this.#class), values));
  }
  /** A descriptor like another, without some attributes and with others in their place. */
  derived(self: number, dropped: readonly string[], added: FontAttributes): Promise<number> {
    const kept = [...this.get(self).values].filter(([key]) => !dropped.includes(key));
    return this.make(new Map([...kept, ...added]));
  }
  /** The attributes in an NSDictionary. */
  async fromDictionary(dictionary: number): Promise<FontAttributes> {
    const { host } = this;
    if (!dictionary) return new Map();
    const send = async (self: number, selector: string, args: number[] = []) =>
      objectResult(await host.send(self, selector, args));
    const keys = await send(dictionary, "allKeys"),
      count = await send(keys, "count"),
      values = new Map<string, number>();
    for (let index = 0; index < count; index++) {
      const key = await send(keys, "objectAtIndex:", [index]);
      values.set(host.text(key), await send(dictionary, "objectForKey:", [key]));
    }
    return values;
  }
  async dictionary(values: FontAttributes): Promise<number> {
    const { host } = this,
      made = objectResult(
        await host.send(await host.loadClass("NSMutableDictionary"), "dictionary"),
      );
    for (const [key, value] of values)
      await host.send(made, "setObject:forKey:", [value, host.string(key)]);
    return made;
  }
  async number(selector: string, word: number): Promise<number> {
    const { host } = this;
    return objectResult(await host.send(await host.loadClass("NSNumber"), selector, [word]));
  }
  size(points: number): Promise<number> {
    return this.number("numberWithFloat:", floatBits(points));
  }
  async traits(symbolic: number): Promise<number> {
    const number = await this.number("numberWithUnsignedInt:", symbolic);
    return this.dictionary(new Map([[SYMBOLIC_TRAIT, number]]));
  }
  async matrix(words: number[]): Promise<number> {
    const { host } = this;
    return objectResult(
      await host.send(await host.loadClass("NSValue"), "valueWithCGAffineTransform:", words),
    );
  }

  async #read(values: FontAttributes): Promise<Descriptor> {
    const { host } = this;
    const text = (key: string) => {
      const pointer = values.get(key);
      return pointer ? host.text(pointer) : undefined;
    };
    const size = values.get(DescriptorKey.Size),
      traits = values.get(DescriptorKey.Traits),
      matrix = values.get(DescriptorKey.Matrix);
    const symbolic =
      traits &&
      objectResult(await host.send(traits, "objectForKey:", [host.string(SYMBOLIC_TRAIT)]));
    return {
      values,
      name: text(DescriptorKey.Name),
      family: text(DescriptorKey.Family),
      face: text(DescriptorKey.Face),
      visible: text(DescriptorKey.Visible),
      textStyle: text(DescriptorKey.TextStyle),
      opened: this.opened.get(text(DescriptorKey.Opened) ?? ""),
      size: size ? floatFromBits(objectResult(await host.send(size, "floatValue"))) : 0,
      traits: symbolic ? objectResult(await host.send(symbolic, "unsignedIntValue")) : 0,
      matrix: matrix ? await this.#transform(matrix) : IDENTITY_TRANSFORM,
    };
  }
  async #transform(value: number): Promise<number[]> {
    const { host } = this;
    return host.withWords(IDENTITY_TRANSFORM.length, async (address) => {
      await host.send(value, "getValue:", [address]);
      return IDENTITY_TRANSFORM.map((_, index) =>
        floatFromBits(host.read(address + index * WORD_BYTES)),
      );
    });
  }

  /** The attributes that name the face of a font. */
  async describe(font: Font): Promise<FontAttributes> {
    const { host, fonts } = this,
      traits =
        (isBold(font) ? SymbolicTrait.Bold : 0) | (isItalic(font) ? SymbolicTrait.Italic : 0),
      family = fonts.familyOf(font.name) ?? familyOfName(font.name);
    // The bold system font is known by the name of the regular one.
    const [face] = matchFaces(systemFaces, { family, traits }, new Set([DescriptorKey.Family])),
      name =
        fonts.installed.find(font.name) || !traits || familyOfName(font.name) !== font.name
          ? font.name
          : (face?.postScript ?? font.name);
    return new Map([
      [DescriptorKey.Name, host.string(name)],
      [DescriptorKey.Family, host.string(family)],
      [DescriptorKey.Size, await this.size(font.size)],
      ...(traits ? ([[DescriptorKey.Traits, await this.traits(traits)]] as const) : []),
    ]);
  }
  /** Every face the app can use, its own first. */
  async faces(): Promise<Face[]> {
    const { installed } = this.fonts;
    await installed.ready();
    return [...installed.all().map((font) => font.face), ...systemFaces];
  }
  async matches(self: number, mandatory: ReadonlySet<string>): Promise<readonly Face[]> {
    const wanted = this.get(self);
    return wanted.opened ? [wanted.opened] : matchFaces(await this.faces(), wanted, mandatory);
  }
  /** What an attribute that is not set would be for the font the descriptor stands for. */
  async attribute(self: number, key: string): Promise<number> {
    const { host } = this,
      own = this.get(self).values.get(key);
    if (own) return own;
    const [face] = await this.matches(self, new Set());
    if (!face) return 0;
    switch (key) {
      case DescriptorKey.Name:
        return host.string(face.postScript);
      case DescriptorKey.Family:
        return host.string(face.family);
      case DescriptorKey.Face:
        return host.string(styleName(face));
      case DescriptorKey.Visible:
        return host.string(face.fullName);
      case DescriptorKey.Traits:
        return this.traits(face.traits);
      default:
        return 0;
    }
  }

  /** An autoreleased UIFont for a descriptor; the system font when no face fits. */
  async font(self: number, asked: number): Promise<number> {
    const { fonts } = this,
      wanted = this.get(self),
      style = wanted.textStyle ? TEXT_STYLES[wanted.textStyle] : undefined;
    const [face] = wanted.textStyle ? [] : await this.matches(self, new Set());
    const scale = wanted.matrix[Transform.ScaleY] ?? 1,
      size = (asked > 0 ? asked : wanted.size || (style?.size ?? defaultFont.size)) * (scale || 1);
    const found = (wanted.opened && faceFont(wanted.opened, size)) ??
      (face && (await fonts.resolve(face.postScript, size))) ?? {
        ...{ ...defaultFont, size },
        weight: wanted.traits & SymbolicTrait.Bold || style?.bold ? "bold" : "normal",
        style: wanted.traits & SymbolicTrait.Italic ? "italic" : "normal",
      };
    // A slant is all of a matrix that text drawing follows besides the scale.
    return fonts.create(wanted.matrix[Transform.Skew] ? { ...found, style: "italic" } : found);
  }
}
