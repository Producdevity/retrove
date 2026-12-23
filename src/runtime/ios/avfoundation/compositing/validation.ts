import { compare, isNumeric, maximum, minimum, subtract } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import { timeWords } from "../time";
import { endOf, ticks } from "../timeline/timeline";
import type { Span } from "../timeline/timeline";
import type { CompositionState, InstructionState, LayerState } from "./plans";

/** Something wrong with a composition, as the delegate method that hears of it and its arguments. */
export interface Problem {
  readonly selector: string;
  readonly args: readonly number[];
}
interface Checked {
  readonly state: CompositionState;
  /** Each instruction with its pointer; undefined for one of the app's own class. */
  readonly instructions: readonly { pointer: number; state: InstructionState | undefined }[];
  readonly layer: (pointer: number) => LayerState | undefined;
  readonly span: Span;
  /** Zero when the tracks are not to be checked. */
  readonly asset: number;
  readonly tracks: ReadonlySet<number>;
  readonly key: (name: string) => number;
}

const FOUND = "videoComposition:shouldContinueValidatingAfterFinding";
const TRACK_SELECTOR = `${FOUND}InvalidTrackIDInInstruction:layerInstruction:asset:`;
const START = ticks(0, 1);

function* valueProblems({ state, key }: Checked): Iterable<Problem> {
  const { frame, size, scale } = state,
    valid = {
      frameDuration: isNumeric(frame) && compare(frame, START) > 0,
      renderSize: size.width > 0 && size.height > 0,
      // iOS composes at full scale only.
      renderScale: scale === 1,
    };
  for (const [name, fine] of Object.entries(valid))
    if (!fine) yield { selector: `${FOUND}InvalidValueForKey:`, args: [key(name)] };
}
function gap(from: Time, to: Time, { start, duration }: Span): Problem | undefined {
  const first = maximum(from, start),
    end = minimum(to, endOf({ start, duration }));
  if (compare(first, end) >= 0) return undefined;
  return {
    selector: `${FOUND}EmptyTimeRange:`,
    args: [...timeWords(first), ...timeWords(subtract(end, first))],
  };
}
function* spanProblems({ instructions, span }: Checked): Iterable<Problem> {
  let reached = START;
  for (const { pointer, state } of instructions) {
    if (!state) continue;
    const { start, duration } = state.span,
      usable = isNumeric(start) && isNumeric(duration) && compare(duration, START) > 0;
    if (!usable || compare(start, reached) < 0) {
      yield { selector: `${FOUND}InvalidTimeRangeInInstruction:`, args: [pointer] };
      continue;
    }
    const empty = gap(reached, start, span);
    if (empty) yield empty;
    reached = endOf(state.span);
  }
  const rest = gap(reached, endOf(span), span);
  if (rest) yield rest;
}
function* trackProblems({ instructions, layer, asset, tracks }: Checked): Iterable<Problem> {
  if (!asset) return;
  for (const { pointer, state } of instructions)
    for (const entry of state?.layers ?? []) {
      const track = layer(entry)?.track;
      if (track !== undefined && !tracks.has(track))
        yield { selector: TRACK_SELECTOR, args: [pointer, entry, asset] };
    }
}

/** What is wrong with a composition for the given span of an asset. */
export function* problems(checked: Checked): Iterable<Problem> {
  yield* valueProblems(checked);
  yield* spanProblems(checked);
  yield* trackProblems(checked);
}
