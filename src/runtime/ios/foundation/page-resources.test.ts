import { expect, test } from "vite-plus/test";
import { embedFiles } from "./page-resources";

const BASE = "file:///Payload/Test.app/";
const read = (path: string) =>
  Promise.resolve(path === "/Payload/Test.app/a b.gif" ? Uint8Array.of(1, 2, 3) : undefined);

test("app files in attributes, handlers and styles are embedded", async () => {
  const data = "data:image/gif;base64,AQID";
  expect(
    await embedFiles(`<img src='a%20b.gif' ontouchstart=this.src='a%20b.gif'>`, BASE, read),
  ).toBe(`<img src='${data}' ontouchstart=this.src='${data}'>`);
  expect(await embedFiles(`<p style="background:url(a%20b.gif)">`, BASE, read)).toBe(
    `<p style="background:url(${data})">`,
  );
});
test("missing files, web addresses and pages without a file address stay as written", async () => {
  const html = `<img src=none.png><img src="http://example.com/a%20b.gif">`;
  expect(await embedFiles(html, BASE, read)).toBe(html);
  const page = "<img src='a%20b.gif'>";
  expect(await embedFiles(page, "applewebdata://id/", read)).toBe(page);
});
