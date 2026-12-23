import { expect, test } from "vite-plus/test";
import { crc32 } from "./crc32";
import { Random } from "../cpu/translation/differential/random";

test("matches the standard CRC-32 check value and continues across chunks", () => {
  const bytes = new TextEncoder().encode("123456789");
  expect(crc32(0, bytes)).toBe(0xcbf43926);
  expect(crc32(crc32(0, bytes.subarray(0, 4)), bytes.subarray(4))).toBe(0xcbf43926);
});

test("every length and split gives the checksum of the bit by bit definition", () => {
  const reference = (bytes: Uint8Array): number => {
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return ~crc >>> 0;
  };
  const random = new Random(11);
  for (let length = 0; length < 200; length++) {
    const bytes = Uint8Array.from({ length }, () => random.word()),
      split = random.below(length + 1);
    expect(crc32(0, bytes)).toBe(reference(bytes));
    expect(crc32(crc32(0, bytes.subarray(0, split)), bytes.subarray(split))).toBe(reference(bytes));
  }
});
