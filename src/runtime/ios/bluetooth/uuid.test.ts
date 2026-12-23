import { expect, test } from "vite-plus/test";
import { uuidBytes, uuidText } from "./uuid";

test("identifiers keep the length they were written in", () => {
  expect(uuidText(uuidBytes("180d") ?? new Uint8Array())).toBe("180D");
  expect(uuidText(uuidBytes("0000180d") ?? new Uint8Array())).toBe("0000180D");
  const long = "0000180D-0000-1000-8000-00805F9B34FB";
  expect(uuidText(uuidBytes(long.toLowerCase()) ?? new Uint8Array())).toBe(long);
});
test("text that is no identifier has no bytes", () => {
  for (const text of ["", "18", "180g", "0000180D-0000"]) expect(uuidBytes(text)).toBeUndefined();
});
