import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { MediaHost } from "../objects/media-host";
import { MediaObjects } from "../objects/media-objects";

/** The errors of the CMSimpleQueue functions. */
export const SimpleQueueStatus = {
  Ok: 0,
  AllocationFailed: -12770,
  RequiredParameterMissing: -12771,
  ParameterOutOfRange: -12772,
  QueueIsFull: -12773,
} as const;

interface SimpleQueue {
  readonly capacity: number;
  /** The app's pointers, which the queue does not retain. */
  readonly elements: number[];
}

/** The CMSimpleQueue functions: a first-in, first-out queue of a fixed size. */
export function simpleQueueFunctions(host: MediaHost): Record<string, CoreFoundationFunction> {
  const queues = new MediaObjects<SimpleQueue>(host, "CMSimpleQueue", {
    dispose: () => Promise.resolve(),
    describe: ({ capacity, elements }) =>
      `CMSimpleQueue capacity=${capacity} count=${elements.length}`,
  });
  return {
    _CMSimpleQueueCreate: (a) => {
      const [capacity, result] = [a(Argument.Second) | 0, a(Argument.Third)];
      if (!result || !capacity) return SimpleQueueStatus.RequiredParameterMissing;
      if (capacity < 0) return SimpleQueueStatus.ParameterOutOfRange;
      if (allocatorDenied(host, a(0))) return SimpleQueueStatus.AllocationFailed;
      host.write(result, queues.create({ capacity, elements: [] }));
      return SimpleQueueStatus.Ok;
    },
    _CMSimpleQueueEnqueue: (a) => {
      const queue = queues.get(a(0)),
        element = a(Argument.Second);
      if (!queue || !element) return SimpleQueueStatus.RequiredParameterMissing;
      if (queue.elements.length >= queue.capacity) return SimpleQueueStatus.QueueIsFull;
      queue.elements.push(element);
      return SimpleQueueStatus.Ok;
    },
    _CMSimpleQueueDequeue: (a) => queues.get(a(0))?.elements.shift() ?? 0,
    _CMSimpleQueueGetHead: (a) => queues.get(a(0))?.elements[0] ?? 0,
    _CMSimpleQueueReset: (a) => {
      const queue = queues.get(a(0));
      if (!queue) return SimpleQueueStatus.RequiredParameterMissing;
      queue.elements.length = 0;
      return SimpleQueueStatus.Ok;
    },
    _CMSimpleQueueGetCapacity: (a) => queues.get(a(0))?.capacity ?? 0,
    _CMSimpleQueueGetCount: (a) => queues.get(a(0))?.elements.length ?? 0,
  };
}
