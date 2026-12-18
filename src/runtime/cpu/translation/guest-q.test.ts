import { describe, expect, test } from "vite-plus/test";
import { GuestState } from "../own/guest-state";
import { qFromCpsr, qToCpsr } from "./guest-q";
import { Ids, bridge, layout } from "./test-bridge";

const Cpsr = {
  User: 0x10,
  Thumb: 0x20,
  N: 0x80000000,
  C: 0x20000000,
  Q: 0x08000000,
  Ge: 0x000a0000,
  /** J, E, A, I and F: the bits the saved base keeps. */
  Control: 0x010001c0,
} as const;

describe("Q state", () => {
  test("maps Q to CPSR bit 27", () => {
    expect(qToCpsr(1)).toBe(Cpsr.Q);
    expect(qToCpsr(0)).toBe(0);
    expect(qFromCpsr(Cpsr.Q)).toBe(1);
    expect(qFromCpsr(~Cpsr.Q >>> 0)).toBe(0);
  });

  test.each([
    ["clear", Cpsr.User],
    ["set", Cpsr.User | Cpsr.Q],
    [
      "set with flags, GE and control bits",
      Cpsr.User | Cpsr.Q | Cpsr.N | Cpsr.C | Cpsr.Ge | Cpsr.Control,
    ],
    [
      "clear with flags, GE and control bits",
      Cpsr.User | Cpsr.N | Cpsr.Ge | Cpsr.Control | Cpsr.Thumb,
    ],
  ])("the register bridge round-trips CPSR exactly: %s", (_, value) => {
    const cpsr = value >>> 0;
    const { bridge: b, view, written } = bridge(cpsr);
    expect(b.enter()).toBe(true);
    expect(view.getUint32(layout.q, true)).toBe(cpsr & Cpsr.Q ? 1 : 0);
    expect(b.cpsr).toBe(cpsr);
    b.leave();
    expect(written.get(Ids.cpsr)).toBe(cpsr);
  });

  test("the saved base no longer holds Q: the state word is the only source", () => {
    const { bridge: b, view } = bridge((Cpsr.User | Cpsr.Q) >>> 0);
    b.enter();
    view.setUint32(layout.q, 0, true);
    expect(b.cpsr).toBe(Cpsr.User);
    view.setUint32(layout.q, 1, true);
    expect(b.cpsr).toBe((Cpsr.User | Cpsr.Q) >>> 0);
  });

  test("Q set by translated code reaches Unicorn when the registers leave", () => {
    const { bridge: b, view, written } = bridge(Cpsr.User);
    b.enter();
    view.setUint32(layout.q, 1, true);
    b.leave();
    expect(written.get(Ids.cpsr)).toBe((Cpsr.User | Cpsr.Q) >>> 0);
  });

  test("a saved translated thread restores its Q", () => {
    const { bridge: b, view } = bridge(Cpsr.User);
    b.enter();
    view.setUint32(layout.q, 1, true);
    const saved = b.save();
    view.setUint32(layout.q, 0, true);
    expect(b.cpsr).toBe(Cpsr.User);
    b.restore(saved);
    expect(b.cpsr).toBe((Cpsr.User | Cpsr.Q) >>> 0);
  });

  test("the own CPU state round-trips CPSR bit 27 and keeps it across thread switches", () => {
    const view = new DataView(new ArrayBuffer(1024));
    const state = new GuestState(
      () => layout,
      () => view,
    );
    expect(view.getUint32(layout.q, true)).toBe(0);
    const value = (Cpsr.User | Cpsr.Q | Cpsr.C | Cpsr.Ge | Cpsr.Control) >>> 0;
    state.cpsr = value;
    expect(view.getUint32(layout.q, true)).toBe(1);
    expect(state.cpsr).toBe(value);
    const saved = state.save();
    state.cpsr = Cpsr.User;
    expect(state.cpsr).toBe(Cpsr.User);
    state.restore(saved);
    expect(state.cpsr).toBe(value);
  });

  test("an explicit CPSR write is the only way Q is cleared", () => {
    const view = new DataView(new ArrayBuffer(1024));
    const state = new GuestState(
      () => layout,
      () => view,
    );
    state.cpsr = (Cpsr.User | Cpsr.Q) >>> 0;
    state.cpsr = Cpsr.User;
    expect(view.getUint32(layout.q, true)).toBe(0);
  });
});
