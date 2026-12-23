import { expect, test } from "vite-plus/test";
import { ChangeCount, ChangeKind } from "./document-state";

test("undoing every change leaves nothing to save", () => {
  const count = new ChangeCount();
  count.update(ChangeKind.Done);
  expect(count.changed).toBe(true);
  count.update(ChangeKind.Undone);
  expect(count.changed).toBe(false);
  count.update(ChangeKind.Undone);
  count.update(ChangeKind.Redone);
  expect(count.changed).toBe(false);
});
test("new work after undoing past a save cannot return to it", () => {
  const count = new ChangeCount();
  count.update(ChangeKind.Undone);
  count.update(ChangeKind.Done);
  expect(count.changed).toBe(true);
});
test("a save keeps the changes made while it ran", () => {
  const count = new ChangeCount();
  count.update(ChangeKind.Done);
  const token = count.token();
  count.update(ChangeKind.Done);
  count.saved(token);
  expect(count.changed).toBe(true);
  count.saved(count.token());
  expect(count.changed).toBe(false);
});
test("a save forgets no new work that replaced what it wrote", () => {
  const count = new ChangeCount();
  count.update(ChangeKind.Done);
  count.update(ChangeKind.Done);
  const token = count.token();
  count.update(ChangeKind.Undone);
  count.update(ChangeKind.Done);
  expect(count.changed).toBe(true);
  count.saved(token);
  expect(count.changed).toBe(true);
});
