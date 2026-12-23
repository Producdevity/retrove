/**
 * How reclaiming spreads its work; a tester sets it with `retrove.codeReclaimTuning`. By default
 * each step is done at once, when the budget is passed; `spread` turns spreading on.
 */
export interface ReclaimTuning {
  /** Milliseconds of arming and dropping in any 16 ms; 0 does each step at once. */
  readonly frameMs: number;
  /** Rounds of arming that leave out a module put back in them; 0 arms every module each round. */
  readonly skipRounds: number;
  /** Share of the budget installed since the last round that starts the next round of arming. */
  readonly watch: number;
  /** Share of the budget live code passes before dropping starts. */
  readonly dropAt: number;
  /** Share of the budget dropping goes down to. */
  readonly keep: number;
  /** Parts of the setting that were not used, so the report shows a mistyped setting. */
  readonly ignored: readonly string[];
}
type Field = Exclude<keyof ReclaimTuning, "ignored">;

export const DEFAULT_RECLAIM_TUNING: ReclaimTuning = {
  frameMs: 0,
  skipRounds: 0,
  watch: 0.25,
  dropAt: 1,
  keep: 0.75,
  ignored: [],
};
/** Steps of at most 2 ms a frame, dropping from 95% of the budget, leaving out modules in use. */
export const SPREAD_RECLAIM_TUNING: ReclaimTuning = {
  ...DEFAULT_RECLAIM_TUNING,
  frameMs: 2,
  skipRounds: 2,
  dropAt: 0.95,
};
const SPREAD = "spread";
const FIELDS: readonly Field[] = ["frameMs", "skipRounds", "watch", "dropAt", "keep"];
const isField = (name: string): name is Field => FIELDS.some((field) => field === name);
const MAX_FRAME_MS = 16;
const MAX_SKIP_ROUNDS = 64;

function valid(field: Field, value: number): boolean {
  if (!Number.isFinite(value)) return false;
  switch (field) {
    case "frameMs":
      return value >= 0 && value <= MAX_FRAME_MS;
    case "skipRounds":
      return Number.isInteger(value) && value >= 0 && value <= MAX_SKIP_ROUNDS;
    default:
      return value > 0 && value <= 1;
  }
}

/**
 * Reads `name=value` pairs separated by commas, such as `frameMs=1,skipRounds=0`, over the
 * defaults, or over the spread tuning when `spread` is among them (`spread,frameMs=4`). `keep` must
 * stay below `dropAt`; otherwise it keeps their default ratio.
 */
export function parseReclaimTuning(text: string | null | undefined): ReclaimTuning {
  const parts = (text ?? "").split(",").map((part) => part.trim()),
    base = parts.includes(SPREAD) ? SPREAD_RECLAIM_TUNING : DEFAULT_RECLAIM_TUNING,
    values: Record<Field, number> = { ...base },
    ignored: string[] = [];
  for (const pair of parts) {
    if (!pair || pair === SPREAD) continue;
    const [name = "", value = ""] = pair.split("=").map((piece) => piece.trim()),
      number = Number(value);
    if (isField(name) && value && valid(name, number)) values[name] = number;
    else ignored.push(pair);
  }
  if (values.keep >= values.dropAt) {
    ignored.push(`keep=${values.keep}`);
    values.keep = (values.dropAt * SPREAD_RECLAIM_TUNING.keep) / SPREAD_RECLAIM_TUNING.dropAt;
  }
  return { ...values, ignored };
}

/** The tuning as the setting would spell it, with what was ignored. */
export function describeReclaimTuning(tuning: ReclaimTuning): string {
  const used = FIELDS.map((field) => `${field}=${tuning[field]}`).join(",");
  return tuning.ignored.length ? `${used}; ignored ${tuning.ignored.join(",")}` : used;
}
