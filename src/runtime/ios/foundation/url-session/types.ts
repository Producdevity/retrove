import type { LoadResult } from "../host/install-responses";
import type { TaskState } from "./constants";
import { type TaskKind } from "./constants";

export type TaskStateValue = (typeof TaskState)[keyof typeof TaskState];
export interface Task {
  readonly pointer: number;
  readonly id: number;
  readonly kind: TaskKind;
  readonly session: SessionRecord;
  /** The request as the app made it and as the transport saw it; retained. */
  readonly original: number;
  current: number;
  /** The task was made from resume data, which Retrove never produces. */
  readonly resume: boolean;
  /** The body comes from a stream the delegate opens. */
  readonly streamed: boolean;
  /** Completion handler block (copied) of the convenience forms, else 0. */
  readonly handler: number;
  /** Upload payload: an NSData, or an NSURL for a file; retained, else 0. */
  readonly body: number;
  state: TaskStateValue;
  started: boolean;
  finishing: boolean;
  loaded: LoadResult | undefined;
  response: number;
  data: number;
  error: number;
  description: number;
  received: bigint;
  sent: bigint;
  expectedReceive: bigint;
  expectedSend: bigint;
  /** Host blocks handed to the delegate for this task; freed when it completes. */
  readonly blocks: number[];
  /** Objects the transfer produced and the task keeps until it completes. */
  readonly owned: number[];
  /** Why the task ends early: set by cancel() or a cancelling response disposition. */
  cancelled: boolean;
}
export interface SessionRecord {
  readonly pointer: number;
  readonly configuration: number;
  readonly delegate: number;
  readonly queue: number;
  readonly shared: boolean;
  readonly background: boolean;
  description: number;
  nextId: number;
  invalidation: "none" | "finish" | "cancel";
  invalidated: boolean;
  readonly tasks: Map<number, Task>;
}
