import { expect, test, vi } from "vite-plus/test";
import {
  applicationId,
  ArchiveKind,
  Platform,
  type InstalledApplication,
} from "../../domain/application";
import { DownloadError } from "../../pwa/kept-files";
import { AppLibraries } from "./app-libraries";

const app = (bundleId: string): InstalledApplication => ({
  ...{ bundleId, platform: Platform.IOS, name: bundleId, version: "1", icon: null, size: 1 },
  id: applicationId(Platform.IOS, bundleId),
  archive: { kind: ArchiveKind.Database, key: bundleId },
  ...{ sourceName: `${bundleId}.ipa`, importedAt: 1, lastPlayedAt: null },
});
const [first, second] = [app("first"), app("second")];
const list = async () => [first, second];

function device() {
  const stored = new Map<string, string>();
  const marker = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
  const keep = vi.fn(async (_app: InstalledApplication) => undefined),
    failed = vi.fn();
  /** A visit to the library in some build. */
  const visit = (build: string) => new AppLibraries({ build, marker: () => marker, keep, failed });
  return { visit, keep, failed };
}

test("the first visit after an update fetches what every installed app needs, once", async () => {
  const { visit, keep } = device();
  await visit("one").updated(list);
  expect(keep.mock.calls).toEqual([[first], [second]]);
  await visit("one").updated(list);
  expect(keep).toHaveBeenCalledTimes(2);
  await visit("two").updated(list);
  expect(keep).toHaveBeenCalledTimes(4);
});

test("a visit without a connection stops at the first app, and the next one tries again", async () => {
  const { visit, keep, failed } = device(),
    offline = new DownloadError("offline");
  keep.mockRejectedValueOnce(offline);
  await visit("one").updated(list);
  expect(keep).toHaveBeenCalledTimes(1);
  expect(failed.mock.calls).toEqual([[first, offline]]);
  await visit("one").updated(list);
  expect(keep).toHaveBeenCalledTimes(3);
  await visit("one").updated(list);
  expect(keep).toHaveBeenCalledTimes(3);
});

test("an app that cannot be read does not keep the others from their libraries", async () => {
  const { visit, keep, failed } = device();
  keep.mockRejectedValueOnce(new Error("Missing archive"));
  await visit("one").updated(list);
  expect(keep).toHaveBeenCalledTimes(2);
  expect(failed).toHaveBeenCalledTimes(1);
  // It has nothing to wait for either, so the next visit does not read every app again.
  await visit("one").updated(list);
  expect(keep).toHaveBeenCalledTimes(2);
});

test("an unreadable app that is added does not make the next visit look at every app", async () => {
  const { visit, keep } = device();
  await visit("one").updated(async () => []);
  keep.mockRejectedValueOnce(new Error("Encrypted executable"));
  await visit("one").added(second);
  await visit("one").updated(list);
  expect(keep.mock.calls).toEqual([[second]]);
});

test("an app added without a connection is looked at again on the next visit", async () => {
  const { visit, keep } = device();
  await visit("one").updated(async () => []);
  keep.mockRejectedValueOnce(new DownloadError("offline"));
  await visit("one").added(second);
  await visit("one").updated(list);
  expect(keep.mock.calls).toEqual([[second], [first], [second]]);
});

test("without storage every visit looks again", async () => {
  const keep = vi.fn(async () => undefined);
  const marker = () => {
    throw new DOMException("", "SecurityError");
  };
  const visit = () => new AppLibraries({ build: "one", marker, keep, failed: vi.fn() });
  await visit().updated(list);
  await visit().updated(list);
  expect(keep).toHaveBeenCalledTimes(4);
});

test("a visit that is closed during a download is repeated by the next one", async () => {
  const { visit, keep } = device(),
    closed = () => new Promise<undefined>(() => undefined);
  keep.mockImplementationOnce(closed);
  void visit("one").updated(list);
  await vi.waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  await visit("one").updated(list);
  expect(keep).toHaveBeenCalledTimes(3);
  keep.mockImplementationOnce(closed);
  void visit("one").added(second);
  await visit("one").updated(list);
  expect(keep).toHaveBeenCalledTimes(6);
});

test("of two apps added at once the last one to be done marks the build", async () => {
  const { visit, keep } = device(),
    library = visit("one");
  await library.updated(async () => []);
  let finish = (): void => undefined;
  keep.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(undefined))));
  const slow = library.added(first);
  await library.added(second);
  await visit("one")
    .updated(async () => {
      expect(keep).toHaveBeenCalledTimes(2);
      throw new Error("looked again");
    })
    .catch((error: unknown) => expect(String(error)).toContain("looked again"));
  finish();
  await slow;
  await visit("one").updated(list);
  expect(keep).toHaveBeenCalledTimes(2);
});
