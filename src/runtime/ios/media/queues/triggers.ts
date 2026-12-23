import type { Time } from "../time/rational";
import { compare } from "../time/arithmetic";

/** CMBufferQueueTriggerCondition. */
export const Condition = {
  DurationLess: 1,
  DurationLessOrEqual: 2,
  DurationGreater: 3,
  DurationGreaterOrEqual: 4,
  MinPresentationChanges: 5,
  MaxPresentationChanges: 6,
  DataReady: 7,
  EndOfData: 8,
  Reset: 9,
  CountLess: 10,
  CountGreater: 11,
} as const;
const COUNT_CONDITIONS: readonly number[] = [Condition.CountLess, Condition.CountGreater];
const DURATION_CONDITIONS: readonly number[] = [
  Condition.DurationLess,
  Condition.DurationLessOrEqual,
  Condition.DurationGreater,
  Condition.DurationGreaterOrEqual,
];
export const comparesCount = (condition: number): boolean => COUNT_CONDITIONS.includes(condition);
export const comparesDuration = (condition: number): boolean =>
  DURATION_CONDITIONS.includes(condition);
export const isCondition = (condition: number): boolean =>
  Object.values<number>(Condition).includes(condition);

export interface Trigger {
  readonly callback: number;
  readonly refcon: number;
  readonly condition: number;
  readonly duration: Time;
  readonly count: number;
  /** Whether the condition held after the last change; the callback runs when it starts to hold. */
  holds: boolean;
}
/** What the conditions look at. */
export interface QueueState {
  readonly duration: Time;
  readonly count: number;
  readonly minimum: Time;
  readonly maximum: Time;
  readonly atEnd: boolean;
  readonly headReady: () => Promise<boolean>;
}

/** Whether a condition that describes a state holds; those that describe an event never do. */
export async function holds(trigger: Trigger, state: QueueState): Promise<boolean> {
  const order = compare(state.duration, trigger.duration);
  switch (trigger.condition) {
    case Condition.DurationLess:
      return order < 0;
    case Condition.DurationLessOrEqual:
      return order <= 0;
    case Condition.DurationGreater:
      return order > 0;
    case Condition.DurationGreaterOrEqual:
      return order >= 0;
    case Condition.DataReady:
      return state.headReady();
    case Condition.EndOfData:
      return state.atEnd;
    case Condition.CountLess:
      return state.count < trigger.count;
    case Condition.CountGreater:
      return state.count > trigger.count;
    default:
      return false;
  }
}
/** Whether a change of the queue was the event that a trigger waits for. */
export function happened(
  { condition }: Trigger,
  before: QueueState,
  after: QueueState,
  wasReset: boolean,
): boolean {
  switch (condition) {
    case Condition.MinPresentationChanges:
      return compare(before.minimum, after.minimum) !== 0;
    case Condition.MaxPresentationChanges:
      return compare(before.maximum, after.maximum) !== 0;
    case Condition.Reset:
      return wasReset;
    default:
      return false;
  }
}
