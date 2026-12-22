import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { expect, test } from "vite-plus/test";
import { findPackages } from "./discover";
import { temporaryFolder } from "./test-host";

test("finds archives and unpacked apps at any depth, each once", async () => {
  const root = await temporaryFolder();
  await mkdir(join(root, "old", "Payload", "Game.app", "Helper.app"), { recursive: true });
  for (const file of ["b.IPA", "._b.IPA", "notes.txt", "old/a.ipa"])
    await writeFile(join(root, file), "");
  await symlink(root, join(root, "old", "loop"));
  const problems: string[] = [];
  const found = await findPackages([root, join(root, "old"), join(root, "gone")], (path) =>
    problems.push(relative(root, path)),
  );
  expect(found.map(({ path, kind }) => [relative(root, path), kind])).toEqual([
    ["b.IPA", "ipa"],
    ["old/Payload/Game.app", "app"],
    ["old/a.ipa", "ipa"],
  ]);
  expect(problems).toEqual(["gone"]);
});
