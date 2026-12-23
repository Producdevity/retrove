import {
  alignmentNamed,
  applyDeclarations,
  Direction,
  ROOT_STYLE,
  type ElementStyle,
} from "./html-styles";
import { BLOCK, LIST, tagStyle } from "./html-tags";
import { htmlTokens, type Attributes } from "./html-tokens";
import { LIST_INDENT, listMarker, markerStops } from "./list-markers";
import {
  DocumentBuilder,
  LINE_SEPARATOR,
  PLAIN_PARAGRAPH,
  type ParagraphFormat,
  type RichDocument,
} from "./model";
import { StyleRules, type StyledElement } from "./style-rules";

interface OpenElement extends StyledElement {
  readonly style: ElementStyle;
  /** How many lists are around it, itself included. */
  readonly depth: number;
  /** The number of the next item of a list. */
  next: number;
}
/** What can come before the body. */
const HEAD = /^(?:html|head|body|title|style|script|meta|link|base|noscript)$/u;
/** Their ends are no line ends of their own. */
const PAGE = /^(?:html|body)$/u;
const EMPTY = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|wbr)$/u;
const SPLIT_LINES = /^(?:p|li|h[1-6])$/u;
/** What an opening tag closes when it is still open, up to the enclosing element named after it. */
const CLOSES: ReadonlyArray<readonly [RegExp, RegExp, RegExp]> = [
  [BLOCK, /^p$/u, /^(?:td|th|li|div|blockquote|body)$/u],
  [/^li$/u, /^li$/u, LIST],
  [/^(?:td|th)$/u, /^(?:td|th)$/u, /^tr$/u],
  [/^tr$/u, /^tr$/u, /^table$/u],
  [/^d[td]$/u, /^d[td]$/u, /^dl$/u],
];
const DATA_URL = /^data:[^,;]*(;[^,]*)?,([^]*)$/u;

/** The bytes of a data URL, or nothing for another or a broken one. */
function dataUrlBytes(url: string): Uint8Array | undefined {
  const [, parameters, body] = DATA_URL.exec(url) ?? [];
  if (body === undefined) return undefined;
  try {
    if (!/;base64/iu.test(parameters ?? ""))
      return new TextEncoder().encode(decodeURIComponent(body));
    return Uint8Array.from(atob(body.replace(/\s/gu, "")), (character) => character.charCodeAt(0));
  } catch (error) {
    if (error instanceof URIError || error instanceof DOMException) return undefined;
    throw error;
  }
}

class HtmlReader {
  readonly #builder = new DocumentBuilder();
  readonly #rules = new StyleRules();
  readonly #open: OpenElement[] = [];
  /** Whether the current paragraph starts with the marker of a list item, and has only that. */
  #marked = false;
  #onlyMarker = false;

  get #element(): OpenElement | undefined {
    return this.#open.at(-1);
  }
  get #style(): ElementStyle {
    return this.#element?.style ?? ROOT_STYLE;
  }
  read(source: string): RichDocument {
    for (const token of htmlTokens(source)) {
      if (token.kind === "text") this.#text(token.text);
      else if (token.kind === "close") this.#close(token.name);
      else this.#start(token.name, token.attributes);
    }
    if (!this.#style.preserve) this.#builder.trimSpace();
    this.#builder.end(this.#paragraph());
    return this.#builder.runs;
  }

  #text(raw: string): void {
    const style = this.#style,
      builder = this.#builder;
    if (this.#element?.tag === "style") this.#rules.add(raw);
    if (style.hidden) return;
    if (raw.trim()) this.#implyBody();
    let text = raw;
    if (style.preserve) text = raw.replace(/\r\n?/gu, "\n");
    else {
      text = raw.replace(/[ \t\r\n\f]+/gu, " ");
      const last = builder.last;
      if (/^[ \t\u2028]?$/u.test(last)) text = text.replace(/^ /u, "");
    }
    if (style.transform === "uppercase") text = text.toUpperCase();
    else if (style.transform === "lowercase") text = text.toLowerCase();
    if (text.trim()) this.#onlyMarker = false;
    if (!style.preserve) return builder.text(text, style.text);
    for (const [index, line] of text.split("\n").entries()) {
      if (index) this.#end();
      builder.text(line, style.text);
    }
  }

  #has(tag: string): boolean {
    return this.#open.some((each) => each.tag === tag);
  }
  /** A document may leave out the tags around its text, but its rules still name them. */
  #implyBody(): void {
    if (this.#has("body")) return;
    this.#close("head");
    if (!this.#has("html")) this.#start("html", new Map());
    this.#start("body", new Map());
  }
  #start(tag: string, attributes: Attributes): void {
    for (const [opening, closed, limit] of CLOSES)
      if (opening.test(tag)) this.#closeOpen(closed, limit);
    if (tag === "body" && this.#has(tag)) return;
    if (!HEAD.test(tag)) this.#implyBody();
    if (tag === "br") return this.#breakLine();
    const parent = this.#element,
      inherited = parent?.style ?? ROOT_STYLE,
      element = { tag, attributes };
    const direction = attributes.get("dir");
    const base: ElementStyle = {
      ...tagStyle(tag, attributes, inherited),
      ...(attributes.has("align") && BLOCK.test(tag)
        ? { alignment: alignmentNamed(attributes.get("align")) ?? inherited.alignment }
        : {}),
      ...(direction
        ? { direction: direction === "rtl" ? Direction.RightToLeft : Direction.LeftToRight }
        : {}),
    };
    const own = applyDeclarations(
      base,
      inherited,
      this.#rules.declarations([...this.#open, element], attributes.get("style")),
    );
    const style = { ...own, hidden: own.hidden || inherited.hidden };
    if (tag === "img" && !style.hidden) this.#image(attributes, style);
    if (style.block && !style.hidden && !this.#onlyMarker) this.#endParagraph();
    if (EMPTY.test(tag)) return;
    const depth = (parent?.depth ?? 0) + Number(LIST.test(tag));
    const opened: OpenElement = {
      ...element,
      ...{ style, depth, next: Number(attributes.get("start") ?? 1) || 1 },
    };
    this.#open.push(opened);
    if (tag === "li" && !style.hidden) this.#mark(opened);
  }
  /** The bullet or number of a list item, between two tabs. */
  #mark({ attributes, style }: OpenElement): void {
    const list = this.#open.findLast(({ tag }) => LIST.test(tag)),
      number = Number(attributes.get("value")) || (list?.next ?? 1);
    if (list) list.next = number + 1;
    const kind = attributes.get("type") ?? style.marker,
      marker = listMarker(kind, list?.tag === "ol", list?.depth ?? 1, number);
    this.#builder.text(`\t${marker}\t`, style.text);
    this.#marked = this.#onlyMarker = true;
  }
  #image(attributes: Attributes, style: ElementStyle): void {
    const data = dataUrlBytes(attributes.get("src") ?? "");
    if (!data) return;
    const size = (name: string) => parseFloat(attributes.get(name) ?? "") || undefined;
    this.#onlyMarker = false;
    this.#builder.image({ data, width: size("width"), height: size("height") }, style.text);
  }
  #breakLine(): void {
    const style = this.#style;
    if (style.hidden) return;
    this.#onlyMarker = false;
    this.#builder.trimSpace();
    const block = this.#open.findLast((each) => each.style.block);
    if (block && SPLIT_LINES.test(block.tag)) this.#builder.text(LINE_SEPARATOR, style.text);
    else this.#end();
  }

  #closeOpen(closed: RegExp, limit: RegExp): void {
    const index = this.#open.findLastIndex(({ tag }) => closed.test(tag) || limit.test(tag)),
      found = this.#open[index];
    if (found && closed.test(found.tag)) this.#closeTo(index);
  }
  #close(name: string): void {
    if (name === "br") return this.#breakLine();
    const index = this.#open.findLastIndex(({ tag }) => tag === name);
    if (index >= 0) this.#closeTo(index);
  }
  #closeTo(index: number): void {
    while (this.#open.length > index) {
      const element = this.#element;
      if (element?.style.block && !element.style.hidden && !PAGE.test(element.tag))
        this.#endParagraph();
      this.#open.pop();
    }
  }
  /** Ends the paragraph so far, if it has text. */
  #endParagraph(): void {
    if (!this.#style.preserve) this.#builder.trimSpace();
    if (this.#builder.open) this.#end();
  }
  #end(): void {
    this.#builder.end(this.#paragraph(), this.#style.text);
    this.#marked = this.#onlyMarker = false;
  }
  #paragraph(): ParagraphFormat {
    const block = this.#open.findLast((each) => each.style.block),
      style = block?.style ?? this.#style,
      depth = block?.depth ?? 0,
      headIndent = style.left + depth * LIST_INDENT;
    return {
      ...PLAIN_PARAGRAPH,
      ...{ alignment: style.alignment, before: style.before, after: style.after, headIndent },
      // The tabs around a marker move its line in.
      firstIndent: this.#marked ? 0 : headIndent + style.indent,
      tailIndent: -style.right,
      minimumLineHeight: style.lineHeight,
      direction: style.direction,
      tabs: this.#marked ? markerStops(style.left, depth) : [],
    };
  }
}

/** Reads the text of an HTML document with its fonts, colors, links, paragraphs and lists. */
export const readHtml = (source: string): RichDocument => new HtmlReader().read(source);
