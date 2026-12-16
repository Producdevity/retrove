import { expect, test, vi } from "vite-plus/test";
import { bridgeNavigation, pageSource, WebPage, type PageNavigation } from "./web-page";

/** Stands in for the page: answers each script through its end of the channel. */
function connectedPage(navigate: (target: PageNavigation) => void = () => undefined) {
  const { port1, port2 } = new MessageChannel();
  const scripts: unknown[] = [];
  port1.onmessage = (event: MessageEvent<{ id: number; code: string }>) => {
    scripts.push(event.data.code);
    if (event.data.code !== "hang") port1.postMessage({ id: event.data.id, result: "done" });
  };
  const page = new WebPage(navigate);
  return { page, port1, port2, scripts };
}

test("location changes go through the bridge and other code stays as written", () => {
  expect(bridgeNavigation("<img ontouchend=location.href='loadstats'>")).toBe(
    "<img ontouchend=retroveLocation.href='loadstats'>",
  );
  expect(bridgeNavigation("window.location = 'a'; document.location.replace('b')")).toBe(
    "retroveLocation.href = 'a'; retroveLocation.replace('b')",
  );
  for (const code of ["location.hash='x'", "if (location.href == 'a')", "map.location = 1"])
    expect(bridgeNavigation(code)).toBe(code);
  expect(pageSource("<p>", 'file:///a"b')).toContain('<base href="file:///a&quot;b">');
});
test("scripts wait for the page to connect and return its answer", async () => {
  const { page, port2, scripts } = connectedPage();
  const answer = page.evaluate("document.title");
  page.connect(port2);
  expect(await answer).toBe("done");
  expect(await page.evaluate("location.href='next'")).toBe("done");
  expect(scripts).toEqual(["document.title", "retroveLocation.href='next'"]);
  page.close();
  expect(await page.evaluate("1")).toBe("");
});
test("a page that closes or never answers gives an empty result", async () => {
  const { page, port2 } = connectedPage();
  page.connect(port2);
  const pending = page.evaluate("hang");
  page.close();
  expect(await pending).toBe("");
  vi.useFakeTimers();
  const silent = new WebPage(() => undefined).evaluate("1");
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  expect(await silent).toBe("");
});
test("the page reports where it wants to go", async () => {
  const target = await new Promise<PageNavigation>((resolve) => {
    const { page, port1, port2 } = connectedPage(resolve);
    page.connect(port2);
    port1.postMessage({ url: "applewebdata://id/loadstats", clicked: true });
  });
  expect(target).toEqual({ url: "applewebdata://id/loadstats", clicked: true });
});
