/** The errors of the CMClock functions. */
export const ClockStatus = {
  Ok: 0,
  MissingRequiredParameter: -12745,
  InvalidParameter: -12746,
  AllocationFailed: -12747,
} as const;
/** The errors of the CMTimebase functions. */
export const TimebaseStatus = {
  Ok: 0,
  MissingRequiredParameter: -12748,
  InvalidParameter: -12749,
  AllocationFailed: -12750,
  TimerIntervalTooShort: -12751,
} as const;
/** The errors of the CMSync functions. */
export const SyncStatus = {
  Ok: 0,
  MissingRequiredParameter: -12752,
  InvalidParameter: -12753,
  RateMustBeNonZero: -12755,
} as const;
