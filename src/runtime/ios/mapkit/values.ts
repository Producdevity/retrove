import { doubleFromBits, doubleWords, WORD_BYTES, writeDouble } from "../abi/scalars";
import type { FoundationHost, GuestArguments } from "../objc/host";
import type { StructureRegistrar } from "../objc/registrars";
import { structureMethod } from "../uikit/host";
import type { Coordinate, MapPoint, MapRect, Region } from "./projection";

export const DOUBLE_BYTES = 8;
export const WORDS_PER_DOUBLE = 2;
/** Doubles in each structure. */
const Doubles = { Pair: 2, Four: 4 } as const;
/** Words each structure takes in an argument list. */
export const Words = { Coordinate: 4, Point: 4, Span: 4, Rect: 8, Region: 8 } as const;

export const doublesAt = (args: GuestArguments, first: number, count: number): number[] =>
  Array.from({ length: count }, (_, index) => {
    const word = first + index * WORDS_PER_DOUBLE;
    return doubleFromBits(args(word), args(word + 1));
  });
export const doubleAt = (args: GuestArguments, word: number): number =>
  doubleFromBits(args(word), args(word + 1));

export const coordinateFrom = ([latitude = 0, longitude = 0]: readonly number[]): Coordinate => ({
  latitude,
  longitude,
});
export const rectFrom = ([x = 0, y = 0, width = 0, height = 0]: readonly number[]): MapRect => ({
  x,
  y,
  width,
  height,
});

export const coordinateAt = (args: GuestArguments, first = 0): Coordinate =>
  coordinateFrom(doublesAt(args, first, Doubles.Pair));
export const pointAt = (args: GuestArguments, first = 0): MapPoint => {
  const [x = 0, y = 0] = doublesAt(args, first, Doubles.Pair);
  return { x, y };
};
export const rectAt = (args: GuestArguments, first = 0): MapRect =>
  rectFrom(doublesAt(args, first, Doubles.Four));
export const regionAt = (args: GuestArguments, first = 0): Region => {
  const [latitude = 0, longitude = 0, latitudeDelta = 0, longitudeDelta = 0] = doublesAt(
    args,
    first,
    Doubles.Four,
  );
  return { center: { latitude, longitude }, latitudeDelta, longitudeDelta };
};

export const coordinateDoubles = ({ latitude, longitude }: Coordinate): number[] => [
  latitude,
  longitude,
];
export const pointDoubles = ({ x, y }: MapPoint): number[] => [x, y];
export const rectDoubles = ({ x, y, width, height }: MapRect): number[] => [x, y, width, height];
export const regionDoubles = ({ center, latitudeDelta, longitudeDelta }: Region): number[] => [
  center.latitude,
  center.longitude,
  latitudeDelta,
  longitudeDelta,
];
/** Doubles as the words of an argument list. */
export const argumentWords = (values: readonly number[]): number[] => values.flatMap(doubleWords);

type Memory = Pick<FoundationHost, "write">;
export const writeDoubles = (host: Memory, address: number, values: readonly number[]): void =>
  values.forEach((value, index) => writeDouble(host.write, address + index * DOUBLE_BYTES, value));
/** `count` pairs of doubles from guest memory, such as an array of coordinates. */
export const readPairs = (
  read: (address: number) => number,
  address: number,
  count: number,
): [number, number][] =>
  Array.from({ length: count }, (_, index) => {
    const at = address + index * Doubles.Pair * DOUBLE_BYTES;
    const [first = 0, second = 0] = doublesAt(
      (word) => read(at + word * WORD_BYTES),
      0,
      Doubles.Pair,
    );
    return [first, second];
  });

/** Registers a method that returns doubles through a hidden pointer, such as an MKMapRect. */
export function doublesMethod(
  host: Memory & { readonly structure: StructureRegistrar },
  className: string,
  selector: string,
  values: (self: number, args: GuestArguments) => readonly number[] | Promise<readonly number[]>,
  classMethod = false,
): void {
  host.structure(
    className,
    classMethod,
    selector,
    structureMethod(async (self, args, destination) =>
      writeDoubles(host, destination, await values(self, args)),
    ),
  );
}
