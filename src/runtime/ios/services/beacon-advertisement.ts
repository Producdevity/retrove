/** The key of the advertisement in the dictionary that CBPeripheralManager takes. */
export const BEACON_KEY = "kCBAdvDataAppleBeaconKey";
/** The signal strength one metre away when the app has not measured its own device. */
export const MEASURED_POWER = -59;
const UUID_BYTES = 16;
const BYTES = 21;
const Offset = { Major: 16, Minor: 18, Power: 20 } as const;
const HEX = 16;
const DIGITS = 2;

/** What a beacon sends: its UUID, major and minor in big-endian order, and the power. */
export function beaconAdvertisement(
  uuid: string,
  major: number,
  minor: number,
  power: number,
): Uint8Array {
  const bytes = new Uint8Array(BYTES),
    view = new DataView(bytes.buffer),
    digits = uuid.replaceAll("-", "");
  for (let index = 0; index < UUID_BYTES; index++)
    bytes[index] = Number.parseInt(digits.slice(index * DIGITS, (index + 1) * DIGITS), HEX);
  view.setUint16(Offset.Major, major);
  view.setUint16(Offset.Minor, minor);
  view.setInt8(Offset.Power, power);
  return bytes;
}
