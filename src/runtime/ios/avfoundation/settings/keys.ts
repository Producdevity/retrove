/** Keys of output settings, by the text of the string that AVFoundation exports. */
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
  BitRate: "AverageBitRate",
  KeyInterval: "MaxKeyFrameInterval",
  KeyDuration: "MaxKeyFrameIntervalDuration",
  Profile: "ProfileLevel",
  Reordering: "AllowFrameReordering",
  FrameRate: "ExpectedFrameRate",
} as const;
