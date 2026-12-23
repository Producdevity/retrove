import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { timeBytes } from "../core-media-time";
import type { MediaHost } from "../objects/media-host";
import { store } from "../objects/media-host";
import { outputTimes } from "../samples/output-times";
import type { SampleBuffers } from "../samples/sample-buffers";
import { isNumeric } from "../time/arithmetic";
import { TIME_WORDS, timeArgument } from "../time/functions";
import { INVALID, ZERO_TIME } from "../time/rational";
import type { Time } from "../time/rational";
import { CallbackTables } from "./buffer-callbacks";
import { BufferQueues } from "./buffer-queues";
import { earliest, endOf, latest, totalOf } from "./queue-state";
import type { ReadableQueue } from "./queue-state";
import { QueueStatus } from "./queue-status";
import { comparesCount, comparesDuration, isCondition } from "./triggers";
import type { Trigger } from "./triggers";

const THRESHOLD_WORD = 4;
const TriggerWord = {
  Callback: 1,
  Refcon: 2,
  Condition: 3,
  Threshold: THRESHOLD_WORD,
  Token: THRESHOLD_WORD + TIME_WORDS,
  CountToken: 5,
} as const;

function queryFunctions(
  host: MediaHost,
  queues: BufferQueues,
): Record<string, CoreFoundationFunction> {
  const time =
    (read: (queue: ReadableQueue) => Time): CoreFoundationFunction =>
    (a) => {
      const queue = queues.get(a(1));
      host.cpu.write(a(0), timeBytes(queue ? read(queue) : INVALID));
      return a(0);
    };
  const query =
    (read: (queue: ReadableQueue) => number | boolean, missing = 0): CoreFoundationFunction =>
    (a) => {
      const queue = queues.get(a(0));
      return queue ? Number(read(queue)) : missing;
    };
  return {
    _CMBufferQueueGetHead: query(({ entries }) => entries[0]?.buffer ?? 0),
    _CMBufferQueueGetBufferCount: query(({ entries }) => entries.length),
    _CMBufferQueueIsEmpty: query(({ entries }) => !entries.length, 1),
    _CMBufferQueueContainsEndOfData: query(({ ended }) => ended),
    _CMBufferQueueIsAtEndOfData: query(({ ended, entries }) => ended && !entries.length),
    _CMBufferQueueGetTotalSize: query(({ entries }) =>
      entries.reduce((total, { size }) => total + size, 0),
    ),
    _CMBufferQueueGetDuration: time(totalOf),
    _CMBufferQueueGetFirstDecodeTimeStamp: time(({ entries }) => entries[0]?.decode ?? INVALID),
    _CMBufferQueueGetFirstPresentationTimeStamp: time(
      ({ entries }) => entries[0]?.presentation ?? INVALID,
    ),
    _CMBufferQueueGetMinDecodeTimeStamp: time((queue) => earliest(queue, "decode")),
    _CMBufferQueueGetMinPresentationTimeStamp: time((queue) => earliest(queue, "presentation")),
    _CMBufferQueueGetMaxPresentationTimeStamp: time(latest),
    _CMBufferQueueGetEndPresentationTimeStamp: time(endOf),
  };
}

function triggerFunctions(
  host: MediaHost,
  queues: BufferQueues,
): Record<string, CoreFoundationFunction> {
  const install = async (
    pointer: number,
    result: number,
    trigger: Omit<Trigger, "holds">,
  ): Promise<number> => {
    // Without a callback and a token the trigger could never be used.
    if (!queues.get(pointer) || (!trigger.callback && !result))
      return QueueStatus.RequiredParameterMissing;
    await queues.install(pointer, trigger, (token) => store(host, result, token));
    return QueueStatus.Ok;
  };
  return {
    _CMBufferQueueInstallTrigger: (a) => {
      const condition = a(TriggerWord.Condition),
        duration = timeArgument(a, TriggerWord.Threshold);
      if (!isCondition(condition) || comparesCount(condition))
        return QueueStatus.InvalidTriggerCondition;
      if (comparesDuration(condition) && !isNumeric(duration))
        return QueueStatus.BadTriggerDuration;
      return install(a(0), a(TriggerWord.Token), {
        callback: a(TriggerWord.Callback),
        refcon: a(TriggerWord.Refcon),
        condition,
        duration,
        count: 0,
      });
    },
    _CMBufferQueueInstallTriggerWithIntegerThreshold: (a) => {
      const condition = a(TriggerWord.Condition);
      if (!comparesCount(condition)) return QueueStatus.InvalidTriggerCondition;
      return install(a(0), a(TriggerWord.CountToken), {
        callback: a(TriggerWord.Callback),
        refcon: a(TriggerWord.Refcon),
        condition,
        duration: ZERO_TIME,
        count: a(TriggerWord.Threshold) | 0,
      });
    },
    _CMBufferQueueRemoveTrigger: (a) => {
      if (!queues.get(a(0)) || !a(1)) return QueueStatus.RequiredParameterMissing;
      return queues.removeTrigger(a(0), a(1)) ? QueueStatus.Ok : QueueStatus.InvalidTriggerToken;
    },
    _CMBufferQueueTestTrigger: async (a) => Number(await queues.test(a(0), a(1))),
  };
}

/** The CMBufferQueue functions. */
export function bufferQueueFunctions(
  host: MediaHost,
  samples: SampleBuffers,
): Record<string, CoreFoundationFunction> {
  const queues = new BufferQueues(host),
    tables = new CallbackTables(host, samples, outputTimes(host, samples));
  return {
    ...queryFunctions(host, queues),
    ...triggerFunctions(host, queues),
    _CMBufferQueueGetCallbacksForUnsortedSampleBuffers: () => tables.forSamples(false),
    _CMBufferQueueGetCallbacksForSampleBuffersSortedByOutputPTS: () => tables.forSamples(true),
    _CMBufferQueueCreate: (a) => {
      const [address, result] = [a(Argument.Third), a(Argument.Fourth)];
      if (!address || !result) return QueueStatus.RequiredParameterMissing;
      const callbacks = tables.read(address);
      if (!callbacks) return QueueStatus.InvalidCallbacks;
      if (allocatorDenied(host, a(0))) return QueueStatus.AllocationFailed;
      host.write(result, queues.create(Math.max(a(1) | 0, 0), callbacks));
      return QueueStatus.Ok;
    },
    _CMBufferQueueSetValidationCallback: (a) => queues.setValidation(a(0), a(1), a(Argument.Third)),
    _CMBufferQueueEnqueue: (a) => queues.enqueue(a(0), a(1)),
    _CMBufferQueueDequeueAndRetain: (a) => queues.dequeue(a(0), false),
    _CMBufferQueueDequeueIfDataReadyAndRetain: (a) => queues.dequeue(a(0), true),
    _CMBufferQueueMarkEndOfData: (a) => queues.markEnd(a(0)),
    _CMBufferQueueReset: (a) => queues.reset(a(0)),
    _CMBufferQueueResetWithCallback: (a) => {
      const [pointer, target, refcon] = [a(0), a(1), a(Argument.Third)];
      return target
        ? queues.reset(pointer, { target, refcon })
        : QueueStatus.RequiredParameterMissing;
    },
    _CMBufferQueueCallForEachBuffer: async (a) => {
      const [queue, target, refcon] = [queues.get(a(0)), a(1), a(Argument.Third)];
      if (!queue || !target) return QueueStatus.RequiredParameterMissing;
      for (const { buffer } of [...queue.entries]) {
        const status = (await host.callGuest(target, [buffer, refcon])) | 0;
        if (status) return status;
      }
      return QueueStatus.Ok;
    },
  };
}
