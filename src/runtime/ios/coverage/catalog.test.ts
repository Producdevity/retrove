import { openAsBlob } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { DownloadError } from "../../../pwa/kept-files";
import { fetchShipped } from "../../cxx/library/shipped-files";
import { keepLibraries } from "./catalog";

const fetched = vi.fn(fetchShipped);
beforeEach(() => {
  fetched.mockClear();
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => vi.unstubAllGlobals());

const libraries = () =>
  fetched.mock.calls
    .map(([url]) => /([^/]+)-armv7\.bin/.exec(typeof url === "string" ? url : "")?.[1])
    .filter((name) => name !== undefined)
    .sort();
const keep = async (fixture: string) =>
  keepLibraries(await openAsBlob(`tests/fixtures/${fixture}.ipa`));

test("an app's libraries are the ones its executable links", async () => {
  await keep("c-libxml2");
  expect(libraries()).toEqual(["libxml2"]);
  fetched.mockClear();
  await keep("cxx-libcxx");
  expect(libraries()).toContain("libcxx");
});

test("an app that needs no library downloads nothing", async () => {
  await keep("smoke");
  expect(fetched).not.toHaveBeenCalled();
});

test("a failed download and an unreadable app are told apart", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  await expect(keep("c-libxml2")).rejects.toBeInstanceOf(DownloadError);
  const unreadable = keepLibraries(new Blob(["no archive"]));
  await expect(unreadable).rejects.not.toBeInstanceOf(DownloadError);
});
