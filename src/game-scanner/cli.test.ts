import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import { isRecord } from "../domain/validation";
import { runScanner } from "./cli";
import {
  ArmSubtype,
  executable,
  executable64,
  framework,
  FOUNDATION,
  ipa,
  temporaryFolder,
} from "./test-host";

const REPOSITORY = fileURLToPath(new URL("../..", import.meta.url));

async function run(...args: string[]) {
  let written = "",
    logged = "";
  const code = await runScanner(args, {
    write: (text) => (written += text),
    log: (text) => (logged += text),
  });
  return { code, written, logged };
}

test("scans a folder with good and bad games and writes both reports", async () => {
  const games = await temporaryFolder(),
    out = join(await temporaryFolder(), "reports", "today");
  const id = (name: string) => ({ CFBundleName: name, CFBundleIdentifier: `test.${name}` });
  const good = ipa(
    id("Good|Game"),
    executable({ imports: [{ name: "_NSLog", library: FOUNDATION }] }),
  );
  const unknown = { name: "_NoSuchFunction", library: framework("Weird") };
  const short = ipa(id("Short"), executable({ imports: [unknown] }));
  for (const [name, bytes] of Object.entries({
    good,
    "good copy": good,
    short,
    corrupt: short.subarray(0, 50),
    locked: ipa(id("Locked"), executable({ encrypted: true, imports: [unknown] })),
    old: ipa(id("Old"), executable({ subtype: ArmSubtype.V6 })),
    modern: ipa(id("Modern"), executable64()),
  }))
    await writeFile(join(games, `${name}.ipa`), bytes);
  const { code, written, logged } = await run(games, "--out", out);
  expect(code).toBe(0);
  expect(written).toBe(`${join(out, "summary.md")}\n${join(out, "report.json")}\n`);
  expect(logged).toContain("[7/7]");
  const text = await readFile(join(out, "summary.md"), "utf8");
  expect(text).toContain(
    "3 games counted in 7 files. 1 of the 2 games scanned in full are complete.",
  );
  expect(text).toContain("It does not mean the game runs");
  expect(text).toContain("Good\\|Game");
  expect(text).toContain("| 1 | Weird | 1 | 1: Short | 2 |");
  expect(text).toContain("| 2 | unlisted symbol | `NoSuchFunction` | Weird |");
  for (const name of ["corrupt", "locked", "old", "modern"])
    expect(text).toMatch(new RegExp(`^- ${name}\\.ipa \\(.+\\): .`, "mu"));
  const report: unknown = JSON.parse(await readFile(join(out, "report.json"), "utf8"));
  if (!isRecord(report)) throw new Error("The report is not an object.");
  expect(report["games"]).toHaveLength(7);
  expect(report["ranking"]).toMatchObject({ counted: 3, judged: 2 });
});

test("explains a missing or wrong folder and writes nothing", async () => {
  const none = await run();
  expect(none).toMatchObject({ code: 1, written: "" });
  expect(none.logged).toContain("Usage:");
  const gone = await run(join(await temporaryFolder(), "gone"));
  expect(gone).toMatchObject({ code: 1, written: "" });
  expect(gone.logged).toContain("gone");
});

test("refuses to put reports in the repository outside the ignored folder", async () => {
  const games = await temporaryFolder();
  for (const out of [REPOSITORY, join(REPOSITORY, "reports"), join(REPOSITORY, "game-scanner")]) {
    const { code, logged } = await run(games, "--out", out);
    expect(code).toBe(1);
    expect(logged).toContain("Reports name your games");
  }
});

test("Git ignores the default output folder", () => {
  const ignored = execFileSync("git", ["check-ignore", "game-scan/report.json"], {
    cwd: REPOSITORY,
    encoding: "utf8",
  });
  expect(ignored.trim()).toBe("game-scan/report.json");
});
