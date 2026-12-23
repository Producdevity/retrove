import { expect, test } from "vite-plus/test";
import { openMedia } from "./open-media";

test("an element is told to load what it has just been given", () => {
  const seen: string[] = [];
  openMedia(
    {
      set src(address: string) {
        seen.push(address);
      },
      load: () => seen.push("load"),
    },
    "blob:movie",
  );
  expect(seen).toEqual(["blob:movie", "load"]);
});
