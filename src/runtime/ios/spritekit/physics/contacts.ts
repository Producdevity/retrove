import type { BodyState } from "./body";
import type { EngineTouch } from "./engine";

/** Two bodies that touch with one or more of their shapes. */
export interface Meeting {
  readonly a: BodyState;
  readonly b: BodyState;
  /** Where and how hard they met, in points and scene coordinates. */
  readonly touch: EngineTouch;
}
export interface ContactEvent {
  readonly begins: boolean;
  readonly meeting: Meeting;
}
interface Pair {
  meeting: Meeting;
  /** How many shapes of the two touch. */
  count: number;
  /** Whether they met in the current frame. */
  met: boolean;
  /** Whether they touched at the end of the last frame. */
  touching: boolean;
}

const IDS = 0x4000000;
const keyOf = (a: BodyState, b: BodyState) => Math.min(a.id, b.id) * IDS + Math.max(a.id, b.id);

/** Turns the touches of shapes into contacts of bodies, each told once for a frame. */
export class Contacts {
  readonly #pairs = new Map<number, Pair>();
  readonly #changed = new Set<Pair>();

  touched(a: BodyState, b: BodyState, touch: EngineTouch): void {
    const key = keyOf(a, b);
    let pair = this.#pairs.get(key);
    if (!pair) {
      if (!touch.begins) return;
      pair = { meeting: { a, b, touch }, count: 0, met: false, touching: false };
      this.#pairs.set(key, pair);
    }
    if (!touch.begins) pair.count = Math.max(0, pair.count - 1);
    else if (pair.count++ === 0 && !pair.met) {
      pair.met = true;
      pair.meeting = { a, b, touch };
    }
    this.#changed.add(pair);
  }
  /** Ends what a body touches, since its shapes are gone or replaced. */
  drop(body: BodyState): void {
    for (const pair of this.#pairs.values())
      if (pair.meeting.a === body || pair.meeting.b === body) {
        pair.count = 0;
        this.#changed.add(pair);
      }
  }
  /** What began and ended since the last call. */
  take(): ContactEvent[] {
    const events: ContactEvent[] = [];
    for (const pair of this.#changed) {
      const { meeting, touching, met } = pair,
        still = pair.count > 0;
      if (!touching && met) events.push({ begins: true, meeting });
      if (!still && (touching || met)) events.push({ begins: false, meeting });
      pair.touching = still;
      pair.met = false;
      if (!still) this.#pairs.delete(keyOf(meeting.a, meeting.b));
    }
    this.#changed.clear();
    return events;
  }
  /** The bodies that touched a body at the end of the last frame. */
  of(body: BodyState): BodyState[] {
    const found: BodyState[] = [];
    for (const { meeting, touching } of this.#pairs.values())
      if (touching && (meeting.a === body || meeting.b === body))
        found.push(meeting.a === body ? meeting.b : meeting.a);
    return found;
  }
}
