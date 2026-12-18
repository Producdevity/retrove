export const Frame = { X: 0, Y: 1, Width: 2, Height: 3 } as const;
export const HALF = 2;
/** UIKit's refresh control is 60 points tall and is triggered by pulling that far. */
export const Metrics = { Height: 60, Title: 16, SpinnerLift: 8 } as const;
export const Slot = {
  Refreshing: "refreshing",
  Title: "attributedTitle",
  Spinner: "spinner",
  Label: "label",
  Inset: "insetApplied",
  Refresh: "refreshControl",
} as const;
