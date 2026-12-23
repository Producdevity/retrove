import { afterEach, expect, test, vi } from "vite-plus/test";
import { downloadChunks, downloadOnly, runsChunks } from "./chunk-downloads";

afterEach(() => vi.unstubAllGlobals());

test("scripts are downloaded once, and again after a failure", async () => {
  const asked: string[] = [];
  let online = false;
  vi.stubGlobal("fetch", async (address: string) => {
    asked.push(address);
    if (!online && address === "/b.js") throw new TypeError("offline");
    return new Response(address === "/gone.js" ? null : "", {
      status: address === "/gone.js" ? 404 : 200,
    });
  });
  await expect(downloadChunks(["/a.js", "/b.js", "/a.css"])).rejects.toThrow("offline");
  online = true;
  await downloadChunks(["/a.js", "/b.js"]);
  await downloadChunks(["/a.js", "/b.js"]);
  expect(asked).toEqual(["/a.js", "/b.js", "/b.js"]);
  await expect(downloadChunks(["/gone.js"])).rejects.toThrow("404");
});

test("chunks for another page are downloaded without running", async () => {
  const seen: boolean[] = [];
  const load = async () => void seen.push(runsChunks());
  await downloadOnly(load);
  await load();
  expect(seen).toEqual([false, true]);
  const failing = () => {
    throw new Error("broken");
  };
  await expect(downloadOnly(failing)).rejects.toThrow("broken");
  expect(runsChunks()).toBe(true);
});
