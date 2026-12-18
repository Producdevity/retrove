import type { GuestArguments } from "../objc/host";

const NSTextAlignment = { Center: 1, Right: 2 } as const;
const CTTextAlignment = { Right: 1, Center: 2 } as const;
/** NSTextAlignment and CTTextAlignment order right and centre the other way round on iOS. */
const SWAPPED = new Map<number, number>([
  [NSTextAlignment.Center, CTTextAlignment.Center],
  [NSTextAlignment.Right, CTTextAlignment.Right],
]);
const swap = (value: number) => SWAPPED.get(value) ?? value;

export const textAlignmentFunctions = {
  _NSTextAlignmentToCTTextAlignment: (a: GuestArguments) => swap(a(0)),
  _NSTextAlignmentFromCTTextAlignment: (a: GuestArguments) => swap(a(0)),
};
