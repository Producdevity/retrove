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
export const CLOCK_NAMES: readonly string[] = [
  "_CMAudioClockCreate",
  ...symbols(
    "CMClock",
    "ConvertHostTimeToSystemUnits GetAnchorTime GetHostTimeClock GetTime Invalidate MakeHostTimeFromSystemUnits MightDrift",
  ),
  ...symbols(
    "CMSync",
    "ConvertTime GetRelativeRate GetRelativeRateAndAnchorTime GetTime MightDrift",
  ),
  ...symbols(
    "CMTimebase",
    "AddTimer AddTimerDispatchSource CreateWithMasterClock CreateWithMasterTimebase CreateWithSourceClock CreateWithSourceTimebase GetEffectiveRate GetMaster GetMasterClock GetMasterTimebase GetRate GetTime GetTimeAndRate GetTimeWithTimeScale GetUltimateMasterClock NotificationBarrier RemoveTimer RemoveTimerDispatchSource SetAnchorTime SetMasterClock SetMasterTimebase SetRate SetRateAndAnchorTime SetSourceClock SetSourceTimebase SetTime SetTimerDispatchSourceNextFireTime SetTimerDispatchSourceToFireImmediately SetTimerNextFireTime SetTimerToFireImmediately",
  ),
];
export const DATA_NAMES: readonly string[] = [
  ...symbols("CMMemoryPool", "Create Flush GetAllocator Invalidate"),
  ...symbols("CMVideoFormatDescription", "CreateFromH264ParameterSets GetH264ParameterSetAtIndex"),
  ...symbols(
    "CMTextFormatDescription",
    "GetDefaultStyle GetDefaultTextBox GetDisplayFlags GetFontName GetJustification",
  ),
  ...symbols(
    "CMTimeCodeFormatDescription",
    "Create GetFrameDuration GetFrameQuanta GetTimeCodeFlags",
  ),
  ...symbols("CMMetadataFormatDescription", "CreateWithKeys GetKeyWithLocalID"),
  "_CMAudioFormatDescriptionCreateSummary",
  "_CMSampleBufferGetOutputSampleTimingInfoArray",
  ...symbols(
    "CVPixelBuffer",
    "CreateResolvedAttributesDictionary CreateWithIOSurface GetIOSurface IsCompatibleWithAttributes",
  ),
  ...symbols(
    "CVPixelFormatDescription",
    "ArrayCreateWithAllPixelFormatTypes CreateWithPixelFormatType RegisterDescriptionWithPixelFormatType",
  ),
];
export const TAP_NAMES: readonly string[] = [
  ...symbols("MTAudioProcessingTap", "Create GetSourceAudio GetStorage"),
  ...symbols("MTCopyLocalizedNameForMedia", "SubType Type"),
];
