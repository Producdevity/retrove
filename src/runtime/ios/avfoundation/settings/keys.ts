/** Keys of output settings; AVFoundation exports each as a string that is its own name. */
export const SoundKey = {
  Format: "AVFormatIDKey",
  Rate: "AVSampleRateKey",
  Channels: "AVNumberOfChannelsKey",
  Layout: "AVChannelLayoutKey",
  Bits: "AVLinearPCMBitDepthKey",
  BigEndian: "AVLinearPCMIsBigEndianKey",
  Float: "AVLinearPCMIsFloatKey",
  Planar: "AVLinearPCMIsNonInterleaved",
  BitRate: "AVEncoderBitRateKey",
  ChannelBitRate: "AVEncoderBitRatePerChannelKey",
} as const;
export const PictureKey = {
  Codec: "AVVideoCodecKey",
  Width: "AVVideoWidthKey",
  Height: "AVVideoHeightKey",
  Compression: "AVVideoCompressionPropertiesKey",
  Aperture: "AVVideoCleanApertureKey",
  Aspect: "AVVideoPixelAspectRatioKey",
  Scaling: "AVVideoScalingModeKey",
  BitRate: "AVVideoAverageBitRateKey",
  KeyInterval: "AVVideoMaxKeyFrameIntervalKey",
  KeyDuration: "AVVideoMaxKeyFrameIntervalDurationKey",
  Profile: "AVVideoProfileLevelKey",
  Reordering: "AVVideoAllowFrameReorderingKey",
  FrameRate: "AVVideoExpectedSourceFrameRateKey",
} as const;
