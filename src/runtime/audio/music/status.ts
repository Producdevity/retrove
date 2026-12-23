/** The errors of MusicPlayer.h. */
export const MusicStatus = {
  Parameter: -50,
  /** memFullErr. */
  Memory: -108,
  TrackIndex: -10859,
  TrackNotFound: -10858,
  EndOfTrack: -10857,
  StartOfTrack: -10856,
  IllegalDestination: -10855,
  NoSequence: -10854,
  InvalidEventType: -10853,
  InvalidPlayerState: -10852,
  InvalidSequenceType: -10846,
  /** kAUGraphErr_InvalidAudioUnit: there is no instrument to make a default graph of. */
  NoGraph: -10864,
  /** kMIDIObjectNotFound. */
  NoEndpoint: -10842,
} as const;
