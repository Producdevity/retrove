import { expect, test } from "vite-plus/test";
import { Attribute, FormatOption, Priority } from "./attributes";
import { Relation } from "./lp";
import { FormatError, parseVisualFormat } from "./visual-format";
const parse = (...input: Parameters<typeof parseVisualFormat>) =>
  parseVisualFormat(...input).constraints;

const none = new Map<string, number>();
const A = { view: "a" },
  B = { view: "b" },
  SUPER = { superview: true };

test("a standard-spaced chain between the superview edges", () => {
  const found = parse("H:|-[a]-[b]-|", 0, none);
  expect(found).toEqual([
    expect.objectContaining({
      first: A,
      firstAttribute: Attribute.Leading,
      second: SUPER,
      secondAttribute: Attribute.Leading,
      constant: 8,
    }),
    expect.objectContaining({
      first: B,
      firstAttribute: Attribute.Leading,
      second: A,
      secondAttribute: Attribute.Trailing,
      constant: 8,
    }),
    expect.objectContaining({
      first: SUPER,
      firstAttribute: Attribute.Trailing,
      second: B,
      secondAttribute: Attribute.Trailing,
      constant: 8,
    }),
  ]);
});

test("views touching with no connection have zero spacing", () => {
  const [link] = parse("V:[a][b]", 0, none);
  expect(link).toMatchObject({
    first: B,
    firstAttribute: Attribute.Top,
    second: A,
    secondAttribute: Attribute.Bottom,
    constant: 0,
  });
});

test("sizes, metrics, view predicates and priorities", () => {
  const found = parse(
    "H:[a(>=40@750,b)]-(gap)-[b(==w)]",
    0,
    new Map([
      ["gap", 12],
      ["w", 90],
    ]),
  );
  expect(found).toEqual([
    expect.objectContaining({
      first: A,
      firstAttribute: Attribute.Width,
      relation: Relation.GreaterOrEqual,
      constant: 40,
      priority: Priority.DefaultHigh,
    }),
    expect.objectContaining({
      first: A,
      firstAttribute: Attribute.Width,
      relation: Relation.Equal,
      second: B,
      secondAttribute: Attribute.Width,
    }),
    expect.objectContaining({
      first: B,
      firstAttribute: Attribute.Leading,
      second: A,
      secondAttribute: Attribute.Trailing,
      constant: 12,
    }),
    expect.objectContaining({ first: B, firstAttribute: Attribute.Width, constant: 90 }),
  ]);
});

test("a flexible gap and explicit left to right options", () => {
  const found = parse("H:|-(>=10)-[a]", FormatOption.LeftToRight, none);
  expect(found[0]).toMatchObject({
    first: A,
    firstAttribute: Attribute.Left,
    secondAttribute: Attribute.Left,
    relation: Relation.GreaterOrEqual,
    constant: 10,
  });
});

test("alignment options chain the views", () => {
  const found = parse("H:[a]-[b]", 1 << Attribute.Top, none);
  expect(found.at(-1)).toMatchObject({
    first: B,
    firstAttribute: Attribute.Top,
    second: A,
    secondAttribute: Attribute.Top,
  });
  expect(() => parse("H:[a]-[b]", 1 << Attribute.Left, none)).toThrow(FormatError);
});

test("malformed formats are rejected", () => {
  for (const format of [
    "H:[a",
    "H:|-[a]-|-|",
    "H:[a(unknown)]x",
    "V:||",
    "H:[a]-[b](",
    "H:[a(>=)]",
  ])
    expect(() => parse(format, 0, none), format).toThrow(FormatError);
});
