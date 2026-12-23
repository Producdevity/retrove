import { describe, expect, test } from "vite-plus/test";
import { readHtml } from "./html-reader";
import { listMarker } from "./list-markers";
import type { RichDocument } from "./model";

const text = (document: RichDocument) => document.map((run) => run.text).join("");
const formatOf = (source: string, part: string) =>
  readHtml(source).find((run) => run.text.includes(part))?.format;
const paragraphOf = (source: string, part: string) =>
  readHtml(source).find((run) => run.text.includes(part))?.paragraph;

describe("the text of an HTML document", () => {
  test("white space collapses and blocks end lines", () => {
    expect(text(readHtml("  Hello \n <b> big</b>  world "))).toBe("Hello big world");
    expect(text(readHtml("<p>One</p>\n<p>Two <i>\n</i></p>"))).toBe("One\nTwo\n");
    expect(text(readHtml("<div>a<div>b</div>c</div>"))).toBe("a\nb\nc\n");
    expect(text(readHtml("<html><body>plain</body></html>"))).toBe("plain");
    expect(text(readHtml("<p>one<p>two"))).toBe("one\ntwo");
  });
  test("a break separates the lines of a paragraph and ends other lines", () => {
    expect(text(readHtml("<p>a<br/> b</p>"))).toBe("a\u2028b\n");
    expect(text(readHtml("a<br>b<br><br>c"))).toBe("a\nb\n\nc");
  });
  test("references, comments and what is not text", () => {
    expect(text(readHtml("a &amp; b&nbsp;&#8364;&#x41;&eacute; &bogus; <!-- <b> -->x"))).toBe(
      "a & b\u00a0€Aé &bogus; x",
    );
    expect(text(readHtml("<head><title>T</title><script>if (a<b) '</p>'</script></head>ok"))).toBe(
      "ok",
    );
    expect(text(readHtml("a <span style='display:none'>b</span>c"))).toBe("a c");
    expect(text(readHtml("1 < 2"))).toBe("1 < 2");
  });
  test("preformatted text keeps its lines and spaces", () => {
    expect(text(readHtml("<pre>a  b\n c</pre>d"))).toBe("a  b\n c\nd");
  });
  test("list items have markers between tabs", () => {
    const source = "<ul><li>One<ul><li>In</li></ul></li><li><p>Two</p></li></ul>";
    expect(text(readHtml(source))).toBe("\t•\tOne\n\t◦\tIn\n\t•\tTwo\n");
    expect(paragraphOf(source, "One")).toMatchObject({
      firstIndent: 0,
      headIndent: 36,
      tabs: [{ location: 11 }, { location: 36 }],
    });
    expect(paragraphOf(source, "In")).toMatchObject({
      headIndent: 72,
      tabs: [{ location: 47 }, { location: 72 }],
    });
    expect(text(readHtml('<ol start="3" type="a"><li>x<li value="27">y</ol>'))).toBe(
      "\tc.\tx\n\taa.\ty\n",
    );
    expect(listMarker("I", true, 1, 1994)).toBe("MCMXCIV.");
  });
});

describe("the formats of an HTML document", () => {
  test("tags set the style, and their ends take it back", () => {
    const [plain, bold, both, after] = readHtml("a<b>b<i>c</i></b>d");
    expect(plain?.format).toMatchObject({ bold: false, size: 12, families: ["TimesNewRomanPSMT"] });
    expect(bold?.format).toMatchObject({ bold: true, italic: false });
    expect(both?.format).toMatchObject({ bold: true, italic: true });
    expect(after?.format).toMatchObject({ bold: false, italic: false });
    expect(formatOf("<h1>x</h1>", "x")).toMatchObject({ size: 24, bold: true });
    expect(paragraphOf("<h1>x</h1>", "x")?.after).toBeCloseTo(16.08);
    expect(paragraphOf("<p>x</p>", "x")).toMatchObject({ after: 12, before: 0 });
  });
  test("font tags and links", () => {
    expect(
      formatOf('<font face="Verdana, Arial" size="5" color="#f00">x</font>', "x"),
    ).toMatchObject({ families: ["Verdana", "Arial"], size: 18, color: [1, 0, 0, 1] });
    expect(formatOf("<font size=+1 color=teal>x</font>", "x")).toMatchObject({
      size: 14,
      color: [0, 128 / 255, 128 / 255, 1],
    });
    expect(formatOf('<a href="http://a.example/?b=1&amp;c=2">x</a>', "x")).toMatchObject({
      link: "http://a.example/?b=1&c=2",
      underline: true,
    });
  });
  test("inline styles", () => {
    const source =
      "<div style=\"font: bold 20px/30px 'Courier New', serif; text-align: center\">a" +
      '<span style="font-size:50%;color:rgba(0,0,255,.5);text-decoration:line-through">b</span></div>';
    expect(formatOf(source, "a")).toMatchObject({
      size: 20,
      bold: true,
      families: ["Courier New", "serif"],
    });
    expect(paragraphOf(source, "a")).toMatchObject({ alignment: 1, minimumLineHeight: 30 });
    expect(formatOf(source, "b")).toMatchObject({ size: 10, color: [0, 0, 1, 0.5], strike: true });
    expect(
      paragraphOf('<p style="margin: 1em 5px 6px 10px; text-indent: 4px">x</p>', "x"),
    ).toMatchObject({ before: 12, after: 6, headIndent: 10, firstIndent: 14, tailIndent: -5 });
  });
  test("style sheets, by weight", () => {
    const sheet =
      "<style>body{font-family:Georgia;font-size:15px} /* x */ .big, #one { font-size: 2em }" +
      " p.big b { color: green } b { color: red } @media print { p { color: blue } }" +
      " i { font-style: normal !important }</style>";
    expect(
      formatOf(`<body>${sheet}</body><body><p class="a big">x<b>y</b></p>`, "x"),
    ).toMatchObject({
      families: ["Georgia"],
      size: 30,
      color: [0, 0, 0, 1],
    });
    expect(formatOf(`${sheet}<p class="big">x<b>y</b></p>`, "y")?.color).toEqual([
      0,
      128 / 255,
      0,
      1,
    ]);
    expect(formatOf(`${sheet}<b>y</b>`, "y")?.color).toEqual([1, 0, 0, 1]);
    expect(formatOf(`${sheet}<i style="font-style:italic">y</i>`, "y")?.italic).toBe(false);
  });
  test("an image in the document itself", () => {
    const [run] = readHtml('<img src="data:image/png;base64,AQID" width="4" height="5">');
    expect(run?.text).toBe("\ufffc");
    expect(run?.image).toEqual({ data: Uint8Array.of(1, 2, 3), width: 4, height: 5 });
  });
  test.each(["data:image/png;base64,A", "data:image/png;base64,%%", "data:text/plain,%E0%A4%A"])(
    "a broken image %s is left out",
    (url) => {
      const runs = readHtml(`<p>before<img src="${url}">after</p>`);
      expect(runs.map(({ text }) => text).join("")).toContain("beforeafter");
      expect(runs.every(({ image }) => image === undefined)).toBe(true);
    },
  );
});
