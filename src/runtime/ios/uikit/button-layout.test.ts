import { expect, test } from "vite-plus/test";
import { buttonLayout, type Frame, type Insets } from "./button-layout";

const NONE: Insets = [0, 0, 0, 0];
const base = {
  content: [0, 0, 100, 50] as Frame,
  image: [20, 10] as const,
  title: [30, 16] as const,
  imageInsets: NONE,
  titleInsets: NONE,
  horizontal: 0,
  vertical: 0,
};
test("an image keeps its own size in the middle of a larger button", () => {
  expect(
    buttonLayout({ ...base, content: [0, 0, 45, 54], image: [25, 14], title: [0, 0] }),
  ).toEqual({ image: [10, 20, 25, 14], title: [35, 27, 0, 0] });
});
test("image and title are centred together and follow the alignment", () => {
  expect(buttonLayout(base)).toEqual({ image: [25, 20, 20, 10], title: [45, 17, 30, 16] });
  expect(buttonLayout({ ...base, horizontal: 1, vertical: 1 })).toEqual({
    image: [0, 0, 20, 10],
    title: [20, 0, 30, 16],
  });
  expect(buttonLayout({ ...base, horizontal: 2, vertical: 2 })).toEqual({
    image: [50, 40, 20, 10],
    title: [70, 34, 30, 16],
  });
});
test("oversized images shrink to the button and the fill alignment stretches", () => {
  const image = { ...base, title: [0, 0] as const };
  expect(buttonLayout({ ...image, image: [200, 90] }).image).toEqual([0, 0, 100, 50]);
  expect(buttonLayout({ ...image, horizontal: 3, vertical: 3 }).image).toEqual([0, 0, 100, 50]);
});
test("insets move each part separately", () => {
  const { image, title } = buttonLayout({
    ...base,
    imageInsets: [0, 10, 0, 0],
    titleInsets: [4, 0, 0, 0],
  });
  expect(image).toEqual([30, 20, 20, 10]);
  expect(title).toEqual([45, 19, 30, 16]);
});
