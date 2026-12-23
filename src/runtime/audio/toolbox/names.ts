const symbols = (names: string): readonly string[] =>
  names.split(/\s+/).flatMap((name) => (name ? [`_${name}`] : []));

/** The AudioToolbox functions whose code loads on demand, by the module that has them. */
export const FileFunctions = symbols(`
  ExtAudioFileCreateWithURL ExtAudioFileWrapAudioFileID ExtAudioFileWrite ExtAudioFileWriteAsync
  AudioFileGetGlobalInfo AudioFileGetGlobalInfoSize
`);
export const QueueFunctions = symbols(`
  AudioQueueDeviceGetCurrentTime AudioQueueDeviceGetNearestStartTime AudioQueueDeviceTranslateTime
  AudioQueueProcessingTapNew AudioQueueProcessingTapDispose AudioQueueProcessingTapGetSourceAudio
  AudioQueueProcessingTapGetQueueTime
`);
export const UnitFunctions = symbols(`
  AUListenerCreate AUListenerCreateWithDispatchQueue AUListenerDispose AUListenerAddParameter
  AUListenerRemoveParameter AUEventListenerCreate AUEventListenerCreateWithDispatchQueue
  AUEventListenerAddEventType AUEventListenerRemoveEventType AUEventListenerNotify AUParameterSet
  AUParameterListenerNotify AUParameterFormatValue AUParameterValueFromLinear
  AUParameterValueToLinear AudioComponentCopyName AudioComponentGetVersion
  AudioComponentInstanceCanDo AudioComponentGetIcon AudioComponentGetLastActiveTime
  AudioComponentRegister AudioOutputUnitPublish AudioOutputUnitGetHostIcon AudioUnitProcess
  AudioUnitProcessMultiple AudioUnitScheduleParameters
`);
export const CodecFunctions = symbols(`
  AudioCodecGetPropertyInfo AudioCodecGetProperty AudioCodecSetProperty AudioCodecInitialize
  AudioCodecUninitialize AudioCodecReset AudioCodecAppendInputData
  AudioCodecAppendInputBufferList AudioCodecProduceOutputPackets
  AudioCodecProduceOutputBufferList
`);
