import { isAac, rollGroups } from "./aac-track";
import { fullBox, joinBytes, words } from "./boxes";

/** Samples of a track that follow one another in the file and are alike. */
export interface SampleRun {
  readonly data: Blob | Uint8Array<ArrayBuffer>;
  /** The samples in `data`; more than one only for uncompressed sound. */
  readonly count: number;
  /** The size of `data`. */
  readonly bytes: number;
  /** How long each sample lasts, in ticks of the media clock. */
  readonly duration: number;
  /** How much later than its decoding time a sample is shown. */
  readonly shift: number;
  readonly key: boolean;
  /** The sample description, counted from zero. */
  readonly description: number;
}
/** Runs that lie next to each other in the file. */
export interface Chunk {
  readonly runs: SampleRun[];
  readonly start: number;
  duration: number;
  bytes: number;
}

/** Values with how often each repeats. */
function repeated(runs: readonly SampleRun[], value: (run: SampleRun) => number): number[][] {
  const entries: number[][] = [];
  for (const run of runs) {
    const last = entries.at(-1),
      current = value(run);
    if (last && last[1] === current) last[0] = (last[0] ?? 0) + run.count;
    else entries.push([run.count, current]);
  }
  return entries;
}
const table = (name: string, entries: readonly (readonly number[])[], version = 0): Uint8Array =>
  fullBox(
    name,
    { version },
    words(entries.length),
    joinBytes(entries.map((entry) => words(...entry))),
  );

const sampleCount = (runs: readonly SampleRun[]): number =>
  runs.reduce((total, run) => total + run.count, 0);

function sizes(runs: readonly SampleRun[]): Uint8Array {
  const total = sampleCount(runs),
    each = runs.map((run) => run.bytes / run.count),
    [first = 0] = each;
  if (each.every((size) => size === first)) return fullBox("stsz", {}, words(first, total));
  const list = runs.flatMap((run, index) =>
    Array.from({ length: run.count }, () => each[index] ?? 0),
  );
  return fullBox("stsz", {}, words(0, total), joinBytes(list.map((size) => words(size))));
}
function chunkRuns(chunks: readonly Chunk[]): number[][] {
  const entries: number[][] = [];
  chunks.forEach((chunk, index) => {
    const entry = [index + 1, sampleCount(chunk.runs), (chunk.runs[0]?.description ?? 0) + 1],
      last = entries.at(-1);
    if (last?.[1] !== entry[1] || last?.at(-1) !== entry.at(-1)) entries.push(entry);
  });
  return entries;
}

/** The boxes that say where the samples of a track are and when they are shown. */
export function sampleTables(
  chunks: readonly Chunk[],
  places: readonly number[],
  descriptions: readonly Uint8Array[],
): Uint8Array[] {
  const runs = chunks.flatMap((chunk) => chunk.runs),
    shifted = runs.some(({ shift }) => shift),
    boxes = [
      fullBox("stsd", {}, words(descriptions.length), ...descriptions),
      table(
        "stts",
        repeated(runs, ({ duration }) => duration),
      ),
    ];
  if (shifted)
    boxes.push(
      table(
        "ctts",
        repeated(runs, ({ shift }) => shift),
        Number(runs.some(({ shift }) => shift < 0)),
      ),
    );
  if (runs.some(({ key }) => !key)) {
    const keys: number[][] = [];
    let sample = 0;
    for (const run of runs) {
      if (run.key) keys.push([sample + 1]);
      sample += run.count;
    }
    boxes.push(table("stss", keys));
  }
  return [
    ...boxes,
    table("stsc", chunkRuns(chunks)),
    sizes(runs),
    table(
      "stco",
      places.map((place) => [place]),
    ),
    ...(descriptions.some(isAac) ? rollGroups(sampleCount(runs)) : []),
  ];
}
