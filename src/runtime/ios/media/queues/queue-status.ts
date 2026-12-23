/** The errors of the CMBufferQueue functions. */
export const QueueStatus = {
  Ok: 0,
  AllocationFailed: -12760,
  RequiredParameterMissing: -12761,
  InvalidCallbacks: -12762,
  EnqueueAfterEndOfData: -12763,
  QueueIsFull: -12764,
  BadTriggerDuration: -12765,
  CannotModifyFromTrigger: -12766,
  InvalidTriggerCondition: -12767,
  InvalidTriggerToken: -12768,
} as const;
