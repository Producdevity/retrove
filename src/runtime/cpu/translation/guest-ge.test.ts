import { describe, expect, test } from "vite-plus/test";
import { GuestState } from "../own/guest-state";
import { geFromCpsr, geToCpsr } from "./guest-ge";
import { Ids, bridge, layout } from "./test-bridge";

const Cpsr = { User: 0x10, Thumb: 0x20, N: 0x80000000, C: 0x20000000, Q: 0x08000000 } as const;

describe("GE state", () => {
  test("maps GE to CPSR bits 19:16", () => {
    expect(geToCpsr(0b1010)).toBe(0x000a0000);
    expect(geToCpsr(0xff)).toBe(0x000f0000);
    expect(geFromCpsr(0xf5a5ffff)).toBe(0b0101);
  });

  test("the register bridge carries GE into and out of the state block", () => {
    const { bridge: b, view, written } = bridge((0x00050000 | Cpsr.N | Cpsr.Q | Cpsr.User) >>> 0);
    expect(b.enter()).toBe(true);
    expect(view.getUint32(layout.ge, true)).toBe(0b0101);
    expect(b.cpsr).toBe((0x00050000 | Cpsr.N | Cpsr.Q | Cpsr.User) >>> 0);
    view.setUint32(layout.ge, 0b1010, true);
    b.leave();
    expect(written.get(Ids.cpsr)).toBe((0x000a0000 | Cpsr.N | Cpsr.Q | Cpsr.User) >>> 0);
  });

  test("a saved translated thread restores its GE", () => {
    const { bridge: b, view } = bridge(Cpsr.User);
    b.enter();
    view.setUint32(layout.ge, 0b0110, true);
    const saved = b.save();
    view.setUint32(layout.ge, 0, true);
    b.restore(saved);
    expect(b.cpsr).toBe((0x00060000 | Cpsr.User) >>> 0);
  });

  test("the own CPU state starts with GE clear and round-trips CPSR bits 19:16", () => {
    const view = new DataView(new ArrayBuffer(1024));
    const state = new GuestState(
      () => layout,
      () => view,
    );
    expect(view.getUint32(layout.ge, true)).toBe(0);
    state.cpsr = (Cpsr.C | 0x000c0000 | Cpsr.User | Cpsr.Thumb) >>> 0;
    expect(view.getUint32(layout.ge, true)).toBe(0b1100);
    expect(state.cpsr).toBe((Cpsr.C | 0x000c0000 | Cpsr.User | Cpsr.Thumb) >>> 0);
    const saved = state.save();
    view.setUint32(layout.ge, 0b0001, true);
    expect(state.cpsr & 0x000f0000).toBe(0x00010000);
    state.restore(saved);
    expect(state.cpsr & 0x000f0000).toBe(0x000c0000);
  });
});
