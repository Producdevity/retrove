import { expect, test } from "vite-plus/test";
import { GuestStorageKey, preferenceNamespaces, removeGuestPreferences } from "./guest-keys";

function storage(entries: Record<string, string>): Storage {
  const values = new Map(Object.entries(entries));
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  };
}
const preferences = (namespace: string) => GuestStorageKey.Preferences + namespace;

test("cloud values belong to their game and are removed with it", () => {
  const saved = storage({
    [preferences("test.game")]: "{}",
    [preferences("test.game") + GuestStorageKey.CloudSuffix]: "{}",
    [preferences("test.other") + GuestStorageKey.CloudSuffix]: "{}",
  });
  expect(preferenceNamespaces(saved)).toEqual(["test.game", "test.other"]);
  removeGuestPreferences(saved, "test.game");
  expect(preferenceNamespaces(saved)).toEqual(["test.other"]);
  expect(saved.length).toBe(1);
});

test("defaults suites belong to their game and are removed with it", () => {
  const suite = (namespace: string, name: string) =>
    preferences(namespace) + GuestStorageKey.SuiteInfix + name;
  const saved = storage({
    [preferences("test.game")]: "{}",
    [suite("test.game", "group.shared")]: "{}",
    [suite("test.other", "group.shared")]: "{}",
  });
  expect(preferenceNamespaces(saved)).toEqual(["test.game", "test.other"]);
  removeGuestPreferences(saved, "test.game");
  expect(preferenceNamespaces(saved)).toEqual(["test.other"]);
  expect(saved.length).toBe(1);
});
