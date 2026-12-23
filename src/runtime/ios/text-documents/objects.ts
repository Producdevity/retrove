import type { RGBA } from "../../graphics/core-graphics/colors/model";
import { floatBits, floatFromBits } from "../abi/scalars";
import type { FrameworkHost } from "../frameworks/framework";
import { FaceKey, matchFaces } from "../uikit/font-matching";
import { SymbolicTrait } from "../uikit/font-attributes";
import { faceFont, type Font } from "../uikit/fonts";
import { isBold, isItalic } from "../uikit/font-catalog";
import { AttributedText, type Attributes } from "../uikit/text/attributed-model";
import { TextAttribute } from "../uikit/text/symbols";
import { ATTACHMENT, PLAIN_PARAGRAPH } from "./model";
import type { DocumentRun, ParagraphFormat, RichDocument, TextFormat } from "./model";

const GENERIC: Readonly<Record<string, string>> = {
  ...{ "sans-serif": "Helvetica", serif: "TimesNewRomanPSMT", monospace: "Courier" },
  ...{ times: "TimesNewRomanPSMT", "system-ui": "Helvetica", "-apple-system": "Helvetica" },
};
const NATURAL_DIRECTION = 0xffff_ffff;

/** Turns documents into UIKit's attribute objects and back. */
export class DocumentObjects {
  constructor(private readonly host: FrameworkHost) {}

  async send(self: number, selector: string, ...args: number[]): Promise<number> {
    return self ? Number(await this.host.service.send(self, selector, args)) : 0;
  }
  async #class(name: string): Promise<number> {
    return (await this.host.core.late.bindings.classNamed?.(name)) ?? 0;
  }
  async #new(name: string, initializer: string, ...args: number[]): Promise<number> {
    const made = await this.send(await this.#class(name), "alloc");
    return this.host.service.autorelease(await this.send(made, initializer, ...args));
  }

  async #font({ families, size, bold, italic }: TextFormat): Promise<number> {
    const { fonts } = this.host.foundation.input,
      faces = await fonts.descriptors.faces(),
      asked = (bold ? SymbolicTrait.Bold : 0) | (italic ? SymbolicTrait.Italic : 0),
      both = new Set<string>([FaceKey.Family, FaceKey.Traits]);
    const named = (name: string) => {
      const [exact] = matchFaces(faces, { name }, new Set([FaceKey.Name])),
        family = exact?.family ?? name;
      if (exact && (exact.traits & asked) === asked) return exact;
      const traits = asked | ((exact?.traits ?? 0) & (SymbolicTrait.Bold | SymbolicTrait.Italic));
      return (
        matchFaces(faces, { family, traits }, both)[0] ??
        exact ??
        matchFaces(faces, { family }, both)[0]
      );
    };
    for (const name of [...families, "Helvetica"]) {
      const face = named(GENERIC[name.toLowerCase()] ?? name);
      if (!face) continue;
      const found: Font = (await fonts.resolve(face.postScript, size)) ?? faceFont(face, size);
      // A family without the wanted face gets its style from the browser.
      return fonts.create({
        ...found,
        ...(bold && !isBold(found) ? { weight: "bold" } : {}),
        ...(italic ? { style: "italic" } : {}),
      });
    }
    return fonts.preferred(size, bold);
  }
  async #color(color: RGBA): Promise<number> {
    return this.send(
      await this.#class("UIColor"),
      "colorWithRed:green:blue:alpha:",
      ...color.map(floatBits),
    );
  }
  number(selector: "Int" | "UnsignedInt" | "Float", value: number): Promise<number> {
    return this.send(
      this.host.service.classNamed("NSNumber"),
      `numberWith${selector}:`,
      selector === "Float" ? floatBits(value) : value,
    );
  }
  async #link(address: string): Promise<number> {
    const text = this.host.service.string(address);
    return (await this.send(await this.#class("NSURL"), "URLWithString:", text)) || text;
  }
  async #paragraph(format: ParagraphFormat): Promise<number> {
    const style = await this.#new("NSMutableParagraphStyle", "init");
    const set = (property: string, points: number) =>
      this.send(style, `set${property}:`, floatBits(points));
    await this.send(style, "setAlignment:", format.alignment);
    if (format.direction !== undefined)
      await this.send(style, "setBaseWritingDirection:", format.direction);
    await set("ParagraphSpacingBefore", format.before);
    await set("ParagraphSpacing", format.after);
    await set("FirstLineHeadIndent", format.firstIndent);
    await set("HeadIndent", format.headIndent);
    await set("TailIndent", format.tailIndent);
    await set("LineSpacing", format.lineSpacing);
    await set("LineHeightMultiple", format.heightMultiple);
    await set("MinimumLineHeight", format.minimumLineHeight);
    await set("MaximumLineHeight", format.maximumLineHeight);
    if (!format.tabs.length) return style;
    const tabs: number[] = [];
    for (const { alignment, location } of format.tabs)
      tabs.push(
        await this.#new(
          "NSTextTab",
          "initWithTextAlignment:location:options:",
          ...[alignment, floatBits(location), 0],
        ),
      );
    await this.send(style, "setTabStops:", this.host.service.array(tabs));
    return style;
  }
  async #image({ image }: DocumentRun): Promise<number> {
    if (!image) return 0;
    const { service, core } = this.host;
    const data = service.autorelease(core.data.archivedData(image.data)),
      made = await this.#new("NSTextAttachment", "initWithData:ofType:", data, 0);
    if (image.width && image.height)
      await this.send(made, "setBounds:", ...[0, 0, image.width, image.height].map(floatBits));
    return made;
  }

  /** The attributed text of a document; its attribute values are autoreleased. */
  async text(document: RichDocument, defaults: Attributes): Promise<AttributedText> {
    const model = new AttributedText({ retain: (pointer) => pointer });
    // Equal formats share their objects, so that equal runs stay one.
    const made = new Map<string, Promise<number>>();
    const shared = (key: unknown, make: () => Promise<number>): Promise<number> => {
      const name = JSON.stringify(key),
        found = made.get(name) ?? make();
      made.set(name, found);
      return found;
    };
    for (const run of document) {
      const { format, paragraph } = run,
        { color, background, link, families, size, bold, italic } = format;
      const attributes: Attributes = new Map(defaults);
      attributes.set(
        TextAttribute.Font,
        await shared({ families, size, bold, italic }, () => this.#font(format)),
      );
      attributes.set(
        TextAttribute.ParagraphStyle,
        await shared(paragraph, () => this.#paragraph(paragraph)),
      );
      const add = async (name: string, value: unknown, make: () => Promise<number>) => {
        if (value) attributes.set(name, await shared([name, value], make));
      };
      if (color) await add(TextAttribute.ForegroundColor, color, () => this.#color(color));
      if (background)
        await add(TextAttribute.BackgroundColor, background, () => this.#color(background));
      if (link) await add(TextAttribute.Link, link, () => this.#link(link));
      await add(TextAttribute.UnderlineStyle, format.underline, () => this.number("Int", 1));
      await add(TextAttribute.StrikethroughStyle, format.strike, () => this.number("Int", 1));
      await add(TextAttribute.Kern, format.kern, () => this.number("Float", format.kern));
      await add(TextAttribute.BaselineOffset, format.rise, () => this.number("Float", format.rise));
      if (run.image) attributes.set(TextAttribute.Attachment, await this.#image(run));
      model.text += run.text;
      model.runs.push({ length: run.text.length, attributes });
    }
    return model;
  }

  async #float(pointer: number | undefined): Promise<number> {
    return pointer ? floatFromBits(await this.send(pointer, "floatValue")) : 0;
  }
  async #format(attributes: Attributes): Promise<TextFormat> {
    const { input } = this.host.foundation,
      pointer = (name: string) => attributes.get(name) ?? 0;
    const font = pointer(TextAttribute.Font),
      { name, size, bold, italic } = font
        ? describeFont(input.fonts.get(font))
        : { name: "Helvetica", size: DEFAULT_SIZE, bold: false, italic: false };
    const color = pointer(TextAttribute.ForegroundColor),
      background = pointer(TextAttribute.BackgroundColor);
    return {
      ...{ families: [name], size, bold, italic },
      color: color ? input.colors.rgba(color) : undefined,
      background: background ? input.colors.rgba(background) : undefined,
      underline: (await this.#float(pointer(TextAttribute.UnderlineStyle))) > 0,
      strike: (await this.#float(pointer(TextAttribute.StrikethroughStyle))) > 0,
      link: await this.#address(pointer(TextAttribute.Link)),
      rise: await this.#float(pointer(TextAttribute.BaselineOffset)),
      kern: await this.#float(pointer(TextAttribute.Kern)),
    };
  }
  async #address(link: number): Promise<string | undefined> {
    if (!link) return undefined;
    const isUrl = await this.send(link, "isKindOfClass:", await this.#class("NSURL"));
    return this.host.service.text(isUrl ? await this.send(link, "absoluteString") : link);
  }
  async #paragraphOf(pointer: number): Promise<ParagraphFormat> {
    const values = this.host.foundation.input.text.styles.paragraph(pointer);
    if (!values) return PLAIN_PARAGRAPH;
    const { layout } = values,
      direction = await this.send(pointer, "baseWritingDirection");
    return {
      ...{ alignment: values.alignment, lineSpacing: values.lineSpacing },
      ...{ before: layout.before, after: layout.after, tabs: layout.tabs ?? [] },
      ...{ firstIndent: layout.firstIndent, headIndent: layout.headIndent },
      ...{ tailIndent: layout.tailIndent, heightMultiple: layout.heightMultiple },
      minimumLineHeight: values.minimumLineHeight,
      maximumLineHeight: values.maximumLineHeight,
      direction: direction >>> 0 === NATURAL_DIRECTION ? undefined : direction,
    };
  }
  /** A range of attributed text as a document. Attachments are left out. */
  async document(model: AttributedText): Promise<RichDocument> {
    const runs: DocumentRun[] = [],
      paragraphs = new Map<number, ParagraphFormat>();
    let start = 0;
    for (const { length, attributes } of model.runs) {
      const text = model.text.slice(start, start + length).replaceAll(ATTACHMENT, ""),
        style = attributes.get(TextAttribute.ParagraphStyle) ?? 0,
        paragraph = paragraphs.get(style) ?? (await this.#paragraphOf(style));
      paragraphs.set(style, paragraph);
      if (text) runs.push({ text, format: await this.#format(attributes), paragraph });
      start += length;
    }
    return runs;
  }
}
const DEFAULT_SIZE = 12;
const describeFont = (font: Font) => ({
  ...{ name: font.name, size: font.size },
  ...{ bold: isBold(font), italic: isItalic(font) },
});
