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
