import { DispatchObject } from "./dispatch-objects";
import type { DispatchQueue } from "./dispatch-queues";
import { TimerSchedule } from "./dispatch-timer";

export const SourceType = { Timer: "timer", DataAdd: "data_add", DataOr: "data_or" } as const;
export type SourceType = (typeof SourceType)[keyof typeof SourceType];

/** A handler: a copied block, or a function that receives the source's context. */
export interface SourceHandler {
  readonly fn: number;
  readonly block: number;
}

/** The state of a timer or data source; sources are created suspended. */
export class DispatchSource extends DispatchObject {
  readonly timer = new TimerSchedule();
  eventHandler: SourceHandler | undefined;
  cancelHandler: SourceHandler | undefined;
  registrationHandler: SourceHandler | undefined;
  suspensions = 1;
  cancelled = false;
  /** Whether the first resume has happened. */
  registered = false;
  /** Whether an event handler call is queued or running. */
  delivering = false;
  cancelDelivered = false;
  /** Data merged since the last delivery, and the data of the delivery in progress. */
  pending = 0;
  delivered = 0;
  constructor(
    handle: number,
    readonly type: SourceType,
    readonly sourceHandle: number,
    readonly mask: number,
    public queue: DispatchQueue,
  ) {
    super(handle);
  }
  get active(): boolean {
    return this.registered && !this.suspensions && !this.cancelled;
  }
  merge(value: number): void {
    this.pending =
      (this.type === SourceType.DataOr ? this.pending | value : this.pending + value) >>> 0;
  }
}
