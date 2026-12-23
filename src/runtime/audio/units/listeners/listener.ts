import type { ToolboxHost } from "../../toolbox/host";
import { hostNow, nanoseconds } from "../../toolbox/time-stamp";
import { withBytes } from "../../toolbox/values";
import { wideWords } from "../../toolbox/words";
import { floatWord } from "../../../ios/libc/float-words";
import { callListener, releaseDestination, runAt } from "./delivery";
import type { Destination } from "./delivery";
import { parameterValue, targetWords } from "./parameters";
import type { Target } from "./parameters";

/** AudioUnitEventType. */
export const EventType = { Value: 0, BeginGesture: 1, EndGesture: 2, Property: 3 } as const;
/** kAUParameterListener_AnyParameter. */
const ANY_PARAMETER = 0xffffffff;

export interface Subscription {
  readonly type: number;
  readonly target: Target;
  /** The guest's object the event is for. */
  readonly object: number;
}
interface Pending extends Subscription {
  readonly time: number;
  readonly value: number;
}
export interface ListenerOptions {
  /** Event listeners get every kind of event with its time, parameter listeners only values. */
  readonly events: boolean;
  /** Seconds between callbacks, and between values that an event listener is told apart. */
  readonly interval: number;
  readonly granularity: number;
  readonly destination: Destination;
}

export const sameTarget = (left: Target, right: Target): boolean =>
  left.unit === right.unit &&
  left.id === right.id &&
  left.scope === right.scope &&
  left.element === right.element;
export const sameSubscription = (left: Subscription, right: Subscription): boolean =>
  left.type === right.type && left.object === right.object && sameTarget(left.target, right.target);

function concerns(subscription: Subscription, type: number, target: Target): boolean {
  if (subscription.type !== type) return false;
  if (target.id === ANY_PARAMETER && type !== EventType.Property)
    return subscription.target.unit === target.unit;
  return sameTarget(subscription.target, target);
}

/** One AUParameterListener or AUEventListener: collects events and hands them out in time. */
export class Listener {
  subscriptions: Subscription[] = [];
  #pending: Pending[] = [];
  #last = -Infinity;
  #scheduled = false;
  #open = true;

  constructor(
    private readonly host: ToolboxHost,
    readonly id: number,
    private readonly options: ListenerOptions,
    private readonly gates: { timer: number; work: number },
  ) {}

  /** Takes note of an event, unless `except` is the object that caused it; 0 is every object. */
  async post(type: number, target: Target, except?: number): Promise<void> {
    const time = hostNow(),
      about = this.subscriptions.filter(
        (entry) =>
          concerns(entry, type, target) &&
          (except === undefined || (except !== 0 && entry.object !== except)),
      );
    for (const subscription of about) {
      const value =
        type === EventType.Property ? 0 : await parameterValue(this.host, subscription.target);
      if (value !== undefined) this.#add({ ...subscription, time, value });
    }
    await this.#schedule();
  }
  async deliver(): Promise<void> {
    this.#scheduled = false;
    this.#last = hostNow();
    for (const event of this.#pending.splice(0)) {
      // The guest may have disposed of the listener or removed the parameter by now.
      if (!this.#open) return;
      if (this.subscriptions.some((entry) => sameSubscription(entry, event)))
        await this.#call(event);
    }
  }
  async close(): Promise<void> {
    this.#open = false;
    this.#pending = [];
    await releaseDestination(this.host, this.options.destination);
  }

  #add(event: Pending): void {
    const index = this.#pending.findLastIndex((entry) =>
        this.options.events
          ? entry.object === event.object && sameTarget(entry.target, event.target)
          : sameSubscription(entry, event),
      ),
      previous = this.#pending[index];
    const joins =
      previous?.type === event.type &&
      (!this.options.events ||
        event.type === EventType.Property ||
        event.time - previous.time < nanoseconds(this.options.granularity));
    if (joins) this.#pending[index] = { ...event, time: previous.time };
    else this.#pending.push(event);
  }
  async #schedule(): Promise<void> {
    if (this.#scheduled || !this.#pending.length) return;
    this.#scheduled = true;
    const when = Math.max(hostNow(), this.#last + nanoseconds(this.options.interval));
    await runAt(this.host, this.options.destination, this.gates, this.id, when);
  }
  async #call({ type, target, object, time, value }: Pending): Promise<void> {
    const { events, destination } = this.options,
      words = Uint32Array.from([...(events ? [type] : []), ...targetWords(target)]),
      when = events ? wideWords(BigInt(Math.floor(time))) : [];
    await withBytes(this.host, new Uint8Array(words.buffer), (at) =>
      callListener(this.host, destination, [object, at, ...when, floatWord(value)]),
    );
  }
}
