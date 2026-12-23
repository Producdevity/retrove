import { expect, test } from "vite-plus/test";
import { reorder } from "./sorting";

test("a sorted list keeps only the members that are still in it, and what is new", () => {
  const list = [3, 1, 2];
  reorder(list, [1, 2, 3]);
  expect(list).toEqual([1, 2, 3]);
  list.splice(0, 2);
  list.push(7, 3);
  reorder(list, [1, 2, 3]);
  expect(list).toEqual([3, 3, 7]);
  list.length = 0;
  reorder(list, [3, 3, 7]);
  expect(list).toEqual([]);
});
test("a part of a list is sorted within its place", () => {
  const list = [9, 3, 2, 8];
  reorder(list, [2, 3], 1, 3);
  expect(list).toEqual([9, 2, 3, 8]);
  list.length = 2;
  reorder(list, [2, 3], 1, 3);
  expect(list).toEqual([9, 2]);
});
