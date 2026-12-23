import { describe, expect, test } from "vite-plus/test";
import { readHtml } from "./html-reader";
import { writeHtml } from "./html-writer";
import { PLAIN_PARAGRAPH, type DocumentRun, type RichDocument } from "./model";
import { readRtf } from "./rtf-reader";
import { writeRtf } from "./rtf-writer";

const text = (document: RichDocument) => document.map((run) => run.text).join("");
const COCOA = String.raw`{\rtf1\ansi\ansicpg1252\cocoartf1265
{\fonttbl\f0\fswiss\fcharset0 Helvetica;\f1\fnil\fcharset204 Georgia-Bold;}
{\colortbl;\red255\green255\blue255;\red255\green0\blue0;}
{\*\expandedcolortbl;;}{\info{\title Not text}}
\pard\tx560\tqc\tx1120\li200\fi-100\ri60\sb40\sa80\sl480\slmult1\qc\partightenfactor0

\f0\fs28 \cf0 Plain \b bold\b0  \cf2\ul red\ulnone \
\pard\pardeftab720\ql{\f1\i\fs20 \'cf\'f0 caf\u233 ? \uc2\u8364 xy\uc1 }end{\field{\*\fldinst{HYPERLINK "http://a.example"}}{\fldrslt link}}\{\}}`;

describe("RTF", () => {
  test("text, escapes and code pages", () => {
    expect(text(readRtf(COCOA))).toBe("Plain bold red\nПр café €endlink{}");
  });
  test("fonts, colors and links", () => {
    const runs = readRtf(COCOA),
      find = (part: string) => runs.find((run) => run.text.includes(part))?.format;
    expect(find("Plain")).toMatchObject({ families: ["Helvetica"], size: 14, bold: false });
    expect(find("Plain")?.color).toBeUndefined();
    expect(find("bold")).toMatchObject({ bold: true });
    expect(find("red")).toMatchObject({ color: [1, 0, 0, 1], underline: true, bold: false });
    expect(find("caf")).toMatchObject({ families: ["Georgia-Bold"], size: 10, italic: true });
    expect(find("link")).toMatchObject({ link: "http://a.example", italic: false });
    expect(find("{}")?.link).toBeUndefined();
  });
  test("paragraphs", () => {
    const [first] = readRtf(COCOA),
      last = readRtf(COCOA).at(-1);
    expect(first?.paragraph).toMatchObject({
      ...{ alignment: 1, headIndent: 10, firstIndent: 5, tailIndent: -3, before: 2, after: 4 },
      heightMultiple: 2,
      tabs: [
        { location: 28, alignment: 0 },
        { location: 56, alignment: 1 },
      ],
    });
    expect(last?.paragraph).toMatchObject({ alignment: 0, headIndent: 0, tabs: [] });
  });
});

const format = {
  ...{ families: ["Georgia-Bold"], size: 13.5, bold: true, italic: false, rise: 0, kern: 1.5 },
  ...{ color: [1, 0, 0, 1] as [number, number, number, number], underline: true, strike: false },
};
const paragraph = {
  ...PLAIN_PARAGRAPH,
  ...{ alignment: 2, before: 3, after: 4, firstIndent: 20, headIndent: 10, tailIndent: -5 },
  ...{ minimumLineHeight: 18, tabs: [{ location: 50, alignment: 1 }] },
};
const document: DocumentRun[] = [
  { text: "a {b}\t\\ é\u2028<&>  €\n", format, paragraph },
  { text: "\nl\u{1f600}", format: { ...format, link: "http://a.example/?x=1&y=2" }, paragraph },
];
test("what is written as RTF reads the same", () => {
  const runs = readRtf(writeRtf(document)),
    [first] = runs;
  expect(text(runs)).toBe(text(document));
  expect(first?.format).toMatchObject(format);
  expect(first?.paragraph).toMatchObject(paragraph);
  expect(runs.at(-1)?.format.link).toBe("http://a.example/?x=1&y=2");
});
test("what is written as HTML reads the same", () => {
  const runs = readHtml(writeHtml(document));
  // The empty paragraph is a line of its own, which ends like the others.
  expect(text(runs)).toBe("a {b}\t\\ é\u2028<&>\u00a0 €\n\u2028\nl\u{1f600}\n");
  expect(runs[0]?.format).toMatchObject(format);
  const { tabs: _, ...kept } = paragraph;
  expect(runs[0]?.paragraph).toMatchObject(kept);
  expect(runs.find((run) => run.text.includes("l"))?.format.link).toBe("http://a.example/?x=1&y=2");
});
