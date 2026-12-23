import { expect, test } from "vite-plus/test";
import { PreparedVideos } from "./prepared-videos";

class Video {
  playsInline = false;
  loadedInTap = false;
  constructor(private readonly page: Page) {}
  load(): void {
    this.loadedInTap = this.page.tapping;
  }
}
class Page extends EventTarget {
  tapping = false;
  created = 0;
  createElement(): Video {
    this.created++;
    return new Video(this);
  }
  gesture(name: string, counts = true): void {
    this.tapping = counts;
    this.dispatchEvent(new Event(name));
    this.tapping = false;
  }
}

test("movies after a tap get elements that were loaded during it", () => {
  const page = new Page();
  const videos = new PreparedVideos(page);
  page.gesture("pointerup");
  const taken = [videos.take(), videos.take(), videos.take(), videos.take()];
  expect(new Set(taken).size).toBe(4);
  expect(taken.every((video) => video.loadedInTap && video.playsInline)).toBe(true);
});

test("a movie before the first tap still gets an element", () => {
  const page = new Page();
  const video = new PreparedVideos(page).take();
  expect(video).toMatchObject({ playsInline: true, loadedInTap: false });
});

test("a tap repairs elements prepared by a key that does not count as a gesture", () => {
  const page = new Page();
  const videos = new PreparedVideos(page);
  page.gesture("keydown", false);
  page.gesture("pointerup");
  expect(videos.take().loadedInTap).toBe(true);
});

test("later taps only replace the elements that were used", () => {
  const page = new Page();
  const videos = new PreparedVideos(page);
  page.gesture("pointerup");
  page.gesture("touchend");
  const before = page.created;
  videos.take();
  page.gesture("keydown");
  expect(page.created).toBe(before + 1);
});
