import { expect, test } from "vite-plus/test";
import { flow, ScrollDirection, type FlowSection } from "./flow";

const section = (overrides: Partial<FlowSection> & Pick<FlowSection, "items">): FlowSection => ({
  inset: [0, 0, 0, 0],
  lineSpacing: 10,
  itemSpacing: 10,
  header: [0, 0],
  footer: [0, 0],
  ...overrides,
});
const square = (count: number, side: number): [number, number][] =>
  Array.from({ length: count }, () => [side, side]);

test("a vertical grid wraps lines and justifies the full ones", () => {
  const result = flow(ScrollDirection.Vertical, [320, 480], [section({ items: square(5, 100) })]);
  const items = result.sections[0]?.items;
  expect(items?.[0]).toEqual([0, 0, 100, 100]);
  expect(items?.[1]).toEqual([110, 0, 100, 100]);
  expect(items?.[2]).toEqual([220, 0, 100, 100]);
  expect(items?.[3]).toEqual([0, 110, 100, 100]);
  expect(items?.[4]).toEqual([110, 110, 100, 100]);
  expect(result.content).toEqual([320, 210]);
});

test("spare room in a full line goes between its items, not into the last line", () => {
  const result = flow(
    ScrollDirection.Vertical,
    [320, 480],
    [section({ items: square(5, 90), itemSpacing: 5 })],
  );
  const items = result.sections[0]?.items;
  expect(items?.[1]?.[0]).toBe(115);
  expect(items?.[2]?.[0]).toBe(230);
  expect(items?.[4]?.[0]).toBe(95);
});

test("insets, headers and footers stack sections", () => {
  const result = flow(
    ScrollDirection.Vertical,
    [200, 400],
    [
      section({ items: square(2, 50), inset: [10, 20, 30, 40], header: [0, 25], footer: [0, 15] }),
      section({ items: square(1, 40) }),
    ],
  );
  const [first, second] = result.sections;
  expect(first?.header).toEqual([0, 0, 200, 25]);
  expect(first?.items[0]).toEqual([20, 35, 50, 50]);
  expect(first?.items[1]).toEqual([80, 35, 50, 50]);
  expect(first?.footer).toEqual([0, 115, 200, 15]);
  expect(second?.items[0]).toEqual([0, 130, 40, 40]);
  expect(result.content).toEqual([200, 170]);
});

test("items of different heights are centred in their line", () => {
  const result = flow(
    ScrollDirection.Vertical,
    [200, 400],
    [
      section({
        items: [
          [50, 100],
          [50, 40],
        ],
      }),
    ],
  );
  expect(result.sections[0]?.items[1]).toEqual([60, 30, 50, 40]);
});

test("a horizontal flow runs lines down and sections across", () => {
  const result = flow(
    ScrollDirection.Horizontal,
    [320, 210],
    [section({ items: square(3, 100) }), section({ items: square(1, 100) })],
  );
  const [first, second] = result.sections;
  expect(first?.items[0]).toEqual([0, 0, 100, 100]);
  expect(first?.items[1]).toEqual([0, 110, 100, 100]);
  expect(first?.items[2]).toEqual([110, 0, 100, 100]);
  expect(second?.items[0]).toEqual([210, 0, 100, 100]);
  expect(result.content).toEqual([310, 210]);
});

test("an item wider than the line sits alone", () => {
  const result = flow(
    ScrollDirection.Vertical,
    [100, 100],
    [
      section({
        items: [
          [150, 20],
          [30, 20],
        ],
      }),
    ],
  );
  expect(result.sections[0]?.items).toEqual([
    [0, 0, 150, 20],
    [0, 30, 30, 20],
  ]);
});
