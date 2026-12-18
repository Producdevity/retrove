import { expect, test } from "vite-plus/test";
import { wordRange } from "./edit-actions";

test("a caret selects the word it touches and nothing between words", () => {
  expect(wordRange("hello big world", 7)).toEqual([6, 3]);
  expect(wordRange("hello big world", 5)).toEqual([0, 5]);
  expect(wordRange("hello  world", 6)).toBeUndefined();
  expect(wordRange("", 0)).toBeUndefined();
});
