import { expect, test } from "vite-plus/test";
import { shiftSelection } from "./updates";

test("deleting items drops them and closes the gap", () => {
  expect(
    shiftSelection(
      [
        [0, 1],
        [0, 3],
        [1, 3],
      ],
      {
        kind: "deleteItems",
        paths: [
          [0, 1],
          [0, 2],
        ],
      },
    ),
  ).toEqual([
    [0, 1],
    [1, 3],
  ]);
});

test("inserting items pushes later ones back", () => {
  expect(
    shiftSelection(
      [
        [0, 0],
        [0, 2],
      ],
      {
        kind: "insertItems",
        paths: [
          [0, 0],
          [0, 1],
        ],
      },
    ),
  ).toEqual([
    [0, 2],
    [0, 4],
  ]);
});

test("section updates move whole sections", () => {
  const selected = [
    [0, 0],
    [2, 5],
  ] as const;
  expect(shiftSelection(selected, { kind: "insertSections", sections: [1] })).toEqual([
    [0, 0],
    [3, 5],
  ]);
  expect(shiftSelection(selected, { kind: "deleteSections", sections: [0] })).toEqual([[1, 5]]);
});

test("moves carry a selection with the item or section", () => {
  expect(
    shiftSelection(
      [
        [0, 0],
        [0, 1],
      ],
      { kind: "moveItem", from: [0, 0], to: [0, 3] },
    ),
  ).toEqual([
    [0, 0],
    [0, 3],
  ]);
  expect(shiftSelection([[2, 4]], { kind: "moveSection", from: 2, to: 0 })).toEqual([[0, 4]]);
});
