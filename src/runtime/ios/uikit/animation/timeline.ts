import {
  CONTENTS_KEY_PATH,
  present,
  type Presented,
  type PresentedLayer,
  type Track,
} from "./presentation";
import { activeDuration, localTime, progressAt, type Schedule } from "./progress";

/** One animation on its parent's timeline; a group has parts of its own instead of a track. */
export interface TimelinePart {
  readonly schedule: Schedule;
  /** Seconds after the parent starts. */
  readonly begin: number;
  readonly showsBefore: boolean;
  readonly showsAfter: boolean;
  readonly track: Track | undefined;
  readonly parts: readonly TimelinePart[];
}
export interface TimelineTarget {
  readonly layer: PresentedLayer;
  readonly picture: PresentedLayer;
}

/** Adds what `part` shows at `elapsed` seconds of its parent's time to `shown`. */
export function presentPart(
  part: TimelinePart,
  elapsed: number,
  target: TimelineTarget,
  shown: Map<PresentedLayer, Presented>,
): void {
  const { schedule, track, parts } = part,
    time = elapsed - part.begin;
  if (time < 0 && !part.showsBefore) return;
  if (time > activeDuration(schedule) && !part.showsAfter) return;
  if (track) {
    const stored = track.keyPath === CONTENTS_KEY_PATH || track.stored;
    const layer = stored ? target.picture : target.layer;
    const values = shown.get(layer) ?? {};
    shown.set(layer, values);
    present(values, layer, track, progressAt(schedule, time));
  }
  const local = localTime(schedule, time);
  for (const child of parts) presentPart(child, local, target, shown);
}
