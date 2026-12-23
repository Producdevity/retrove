import { IDBDatabase, IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { gameFailure, isCrash } from "../player/failure";
import {
  TranslationDatabase,
  TranslationStore,
} from "../runtime/cpu/translation/translation-store";
import { requestResult, transaction, type TransactionOptions } from "./database";
import { LibraryDatabase } from "./library-database";
import { pageWrites } from "./page-writes";

const page = vi.hoisted(() => {
  const target = new EventTarget();
  vi.stubGlobal("window", target);
  vi.stubGlobal("document", { hidden: false });
  return target;
});
/** The browser tells the document, from where the event reaches the window. */
const show = (hidden: boolean): void => {
  Reflect.set(document, "hidden", hidden);
  page.dispatchEvent(new Event("visibilitychange"));
};
const leave = (): boolean => page.dispatchEvent(new Event("pagehide"));
const comeBack = (): boolean => page.dispatchEvent(new Event("pageshow"));
const STORE = "store";
const ABORTED = { name: "AbortError" };

async function open(): Promise<IDBDatabase> {
  const request = new IDBFactory().open("test");
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  return requestResult(request);
}
let db: IDBDatabase;
beforeEach(async () => {
  db = await open();
});
afterEach(() => {
  comeBack();
  vi.restoreAllMocks();
  db.close();
});
const read = (key = "key"): Promise<unknown> =>
  transaction(db, [STORE], "readonly", (tx) => requestResult(tx.objectStore(STORE).get(key)));
/** Reads before it writes, as most of the app's writes do. */
const write = (value: string, key = "key"): Promise<void> =>
  transaction(db, [STORE], "readwrite", async (tx) => {
    await requestResult(tx.objectStore(STORE).get(key));
    await requestResult(tx.objectStore(STORE).put(value, key));
  });

describe("writes of a page that goes away", () => {
  it("are aborted, also the ones that wait for another", async () => {
    await write("saved");
    const writes = [write("late"), write("later")].map((late) =>
      expect(late).rejects.toMatchObject(ABORTED),
    );
    leave();
    await Promise.all(writes);
    expect(await read()).toBe("saved");
  });
  it("are aborted after their last request, and nothing calls that a crash", async () => {
    let done = (): void => undefined;
    const put = new Promise<void>((resolve) => (done = resolve));
    const late = transaction(db, [STORE], "readwrite", async (tx) => {
      await requestResult(tx.objectStore(STORE).put("late", "key"));
      done();
    });
    const failed = late.catch((error: unknown) => error);
    await put;
    leave();
    const error = await failed;
    expect(error).toMatchObject(ABORTED);
    expect(isCrash(gameFailure(new Error("Guest failed", { cause: error })))).toBe(false);
    expect(await read()).toBeUndefined();
  });
  it("do not start any more, while reads do", async () => {
    await write("saved");
    leave();
    const started = vi.spyOn(IDBDatabase.prototype, "transaction");
    await expect(write("late")).rejects.toMatchObject(ABORTED);
    expect(started).not.toHaveBeenCalled();
    expect(await read()).toBe("saved");
  });
  it("work again once the page is back", async () => {
    leave();
    await expect(write("late")).rejects.toMatchObject(ABORTED);
    comeBack();
    await write("back");
    expect(await read()).toBe("back");
  });
  it("work again once the page is seen, even if nothing said that it came back", async () => {
    leave();
    show(true);
    await expect(write("late")).rejects.toMatchObject(ABORTED);
    show(false);
    await write("back");
    expect(await read()).toBe("back");
  });
  it("are refused for an earlier visit, and only for that", async () => {
    const visit = (options: TransactionOptions): Promise<void> =>
      transaction(
        db,
        [STORE],
        "readwrite",
        async (tx) => {
          await requestResult(tx.objectStore(STORE).put("visited", "key"));
        },
        options,
      );
    const { visit: first } = pageWrites;
    // The first showing of a page is no return.
    comeBack();
    await visit({ visit: first });
    leave();
    const { visit: opened } = pageWrites;
    await expect(visit({ visit: opened })).rejects.toMatchObject(ABORTED);
    comeBack();
    await expect(visit({ visit: first })).rejects.toMatchObject(ABORTED);
    // What opened while the page was away belongs to its return.
    await visit({ visit: opened });
  });
  it("stay when they are already committing", async () => {
    const committing = transaction(db, [STORE], "readwrite", (tx) => {
      tx.objectStore(STORE).put("kept", "key");
      tx.commit();
      return Promise.resolve();
    });
    leave();
    await committing;
    expect(await read()).toBe("kept");
  });
  it("go on while the page is only in the background", async () => {
    const saving = write("kept");
    show(true);
    await saving;
    await write("also kept", "other");
    show(false);
    expect(await read()).toBe("kept");
    expect(await read("other")).toBe("also kept");
  });
  it("keep their own error when they failed by themselves", async () => {
    const failing = transaction(db, [STORE], "readwrite", () =>
      Promise.reject(new Error("Not a save.")),
    );
    const failed = expect(failing).rejects.toThrow("Not a save.");
    await Promise.resolve();
    leave();
    await failed;
  });
  it("include those of the library", async () => {
    const library = new LibraryDatabase(new IDBFactory()),
      file = new File(["archive"], "a.ipa");
    await library.storeArchive(file, "first");
    const late = expect(library.storeArchive(file, "second")).rejects.toMatchObject(ABORTED);
    await Promise.resolve();
    leave();
    await late;
    expect(await library.archiveKeys()).toEqual(["first"]);
    comeBack();
    await library.storeArchive(file, "second");
    expect(await library.archiveKeys()).toEqual(["first", "second"]);
  });
});

describe("translations of a page that goes away", () => {
  it("are committed at once, so none stays open", async () => {
    const database = new TranslationDatabase(new IDBFactory()),
      translations = await database.database(),
      started = vi.spyOn(IDBDatabase.prototype, "transaction");
    leave();
    const saved = database.put(translations, TranslationStore.Profiles, "app", "profile");
    const result: unknown = started.mock.results[0]?.value;
    if (!(typeof result === "object" && result && "abort" in result)) throw new Error("No write.");
    const { abort } = result;
    // A transaction that is committing can no longer be aborted.
    expect(() => {
      if (typeof abort === "function") Reflect.apply(abort, result, []);
    }).toThrow(expect.objectContaining({ name: "InvalidStateError" }));
    await saved;
    expect(await database.get(TranslationStore.Profiles, "app")).toBe("profile");
  });
  it("are not removed half way", async () => {
    const database = new TranslationDatabase(new IDBFactory()),
      translations = await database.database();
    await database.put(translations, TranslationStore.Profiles, "app", "profile");
    const late = [database.removeApp("app"), database.clear()].map((removal) =>
      expect(removal).rejects.toMatchObject(ABORTED),
    );
    await Promise.resolve();
    leave();
    await Promise.all(late);
    await expect(database.clear()).rejects.toMatchObject(ABORTED);
    expect(await database.get(TranslationStore.Profiles, "app")).toBe("profile");
    comeBack();
    await database.clear();
    expect(await database.summary()).toEqual({ apps: 0, modules: 0, bytes: 0 });
  });
});
