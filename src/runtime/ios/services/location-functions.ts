import { WORD_BYTES } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import { coordinateAt } from "./location-values";

const MAX_LATITUDE = 90;
const MAX_LONGITUDE = 180;
/** Words of a CLLocationCoordinate2D: latitude then longitude, two words each. */
const COORDINATE_WORDS = 4;

/**
 * CLLocationCoordinate2D is 16 bytes, so Make returns it through the pointer in r0 and its
 * doubles fill r1 to r3 and the stack; IsValid takes the struct in r0 to r3.
 */
export function locationFunctions(
  write: (address: number, value: number) => void,
): Record<string, (args: GuestArguments) => unknown> {
  return {
    _CLLocationCoordinate2DMake: (a) => {
      for (let word = 0; word < COORDINATE_WORDS; word++)
        write(a(0) + word * WORD_BYTES, a(word + 1));
    },
    _CLLocationCoordinate2DIsValid: (a) => {
      const { latitude, longitude } = coordinateAt(a, 0);
      return Number(
        latitude >= -MAX_LATITUDE &&
          latitude <= MAX_LATITUDE &&
          longitude >= -MAX_LONGITUDE &&
          longitude <= MAX_LONGITUDE,
      );
    },
  };
}
