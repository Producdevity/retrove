import { expect, test } from "vite-plus/test";
import { faultOf, GuestMemoryFault, hasManagedCode } from "./memory-fault";

test("bundles with Mono's class library hold managed code", () => {
  expect(hasManagedCode(["Payload/Game.app/Data/Managed/mscorlib.dll"])).toBe(true);
  expect(hasManagedCode(["Payload/Game.app/Game", "Payload/Game.app/mscorlib.dll.txt"])).toBe(
    false,
  );
});
test("a fault nobody catches names the access", () => {
  const error = new GuestMemoryFault(0x4001, { address: 8, access: "read" });
  expect(error.message).toContain("unmapped read of 0x");
  expect(faultOf(error)).toEqual({ address: 8, access: "read" });
  expect(faultOf(new Error("other"))).toBeUndefined();
});
