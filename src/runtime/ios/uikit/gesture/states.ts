/** UIGestureRecognizerState; a discrete recognizer reports Recognized, which equals Ended. */
export const GestureState = {
  Possible: 0,
  Began: 1,
  Changed: 2,
  Ended: 3,
  Cancelled: 4,
  Failed: 5,
} as const;
