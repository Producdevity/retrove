/** What the code that media-functions.ts downloads on demand provides. */
const symbols = (prefix: string, names: string): string[] =>
  names.split(" ").map((name) => `_${prefix}${name}`);

export const QUEUE_NAMES: readonly string[] = [
  ...symbols("CMSimpleQueue", "Create Dequeue Enqueue GetCapacity GetCount GetHead Reset"),
  ...symbols(
    "CMBufferQueue",
    "CallForEachBuffer ContainsEndOfData Create DequeueAndRetain DequeueIfDataReadyAndRetain Enqueue GetBufferCount GetCallbacksForSampleBuffersSortedByOutputPTS GetCallbacksForUnsortedSampleBuffers GetDuration GetEndPresentationTimeStamp GetFirstDecodeTimeStamp GetFirstPresentationTimeStamp GetHead GetMaxPresentationTimeStamp GetMinDecodeTimeStamp GetMinPresentationTimeStamp GetTotalSize InstallTrigger InstallTriggerWithIntegerThreshold IsAtEndOfData IsEmpty MarkEndOfData RemoveTrigger Reset ResetWithCallback SetValidationCallback TestTrigger",
  ),
];
