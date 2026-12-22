import { mkdir, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { errorMessage } from "../domain/validation";
import { loadApiLists } from "./api-lists";
import { findPackages } from "./discover";
import { markDuplicates } from "./duplicates";
import { counted, type Game } from "./model";
import { rankGames } from "./rank";
import { scanGame } from "./scan";
import { summary } from "./summary";

const USAGE = `Usage: node src/game-scanner/main.ts <folder>... [--out <folder>]

Ranks the iOS APIs that games need and Retrove lacks. Folders are searched for .ipa files and
unpacked .app folders. Writes summary.md and report.json to --out, by default game-scan/ in
this repository, which Git ignores. Nothing is sent over the network.
`;
const REPOSITORY = fileURLToPath(new URL("../..", import.meta.url));
/** Listed in .gitignore, because the reports name the user's games. */
const DEFAULT_OUTPUT = join(REPOSITORY, "game-scan");
const JSON_INDENT = 1;

export interface Output {
  readonly write: (text: string) => void;
  /** Progress and errors. */
  readonly log: (text: string) => void;
}
const terminal: Output = {
  write: (text) => process.stdout.write(text),
  log: (text) => process.stderr.write(text),
};

function options(args: readonly string[]) {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: { out: { type: "string" }, help: { type: "boolean", short: "h" } },
    allowPositionals: true,
  });
  return { folders: positionals, output: values.out ?? DEFAULT_OUTPUT, help: values.help };
}
function isInside(folder: string, path: string): boolean {
  const steps = relative(folder, path);
  return !isAbsolute(steps) && steps.split(sep)[0] !== "..";
}
/** The site's source archive includes untracked files, so a report elsewhere here could be published. */
function requirePrivate(output: string): void {
  if (isInside(REPOSITORY, output) && !isInside(DEFAULT_OUTPUT, output))
    throw new Error(
      `Reports name your games, and ${output} is in the repository. Use ${DEFAULT_OUTPUT} or a folder outside it.`,
    );
}
function progress(game: Game, index: number, total: number, milliseconds: number): string {
  const missing = counted(game) ? `, ${game.apis.required.length} missing` : "";
  return `[${index}/${total}] ${game.name}: ${game.status}${missing} (${Math.round(milliseconds)} ms)\n`;
}

async function scanFolders(
  folders: readonly string[],
  output: string,
  { write, log }: Output,
): Promise<void> {
  requirePrivate(output);
  for (const folder of folders) await stat(folder);
  const lists = await loadApiLists();
  const unreadable: { path: string; reason: string }[] = [];
  const found = await findPackages(
    folders.map((folder) => resolve(folder)),
    (path, error) => {
      unreadable.push({ path, reason: errorMessage(error) });
      log(`Could not read ${path}: ${errorMessage(error)}\n`);
    },
  );
  const scanned: Game[] = [];
  // One at a time, so that only one executable is in memory.
  for (const each of found) {
    const start = performance.now();
    const game = await scanGame(lists, each);
    scanned.push(game);
    log(progress(game, scanned.length, found.length, performance.now() - start));
  }
  const games = markDuplicates(scanned),
    ranking = rankGames(games),
    text = summary(games, ranking);
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "summary.md"), text);
  await writeFile(
    join(output, "report.json"),
    `${JSON.stringify({ ios: lists.reference.ios, ranking, games, unreadable }, null, JSON_INDENT)}\n`,
  );
  write(`${join(output, "summary.md")}\n${join(output, "report.json")}\n`);
}

/** Runs the scanner and returns the process exit code. */
export async function runScanner(args: readonly string[], io: Output = terminal): Promise<number> {
  try {
    const { folders, output, help } = options(args);
    if (help) io.write(USAGE);
    else if (folders.length) await scanFolders(folders, resolve(output), io);
    else throw new Error(`No folder given.\n\n${USAGE}`);
    return 0;
  } catch (error) {
    io.log(`${errorMessage(error)}\n`);
    return 1;
  }
}
