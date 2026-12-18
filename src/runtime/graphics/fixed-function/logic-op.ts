import type { DiagnosticSink } from "../../ios/libc/files/types";
import { GL, type GraphicsBridge } from "./host";

export const LogicOp = {
  Clear: 0x1500,
  And: 0x1501,
  AndReverse: 0x1502,
  Copy: 0x1503,
  AndInverted: 0x1504,
  Noop: 0x1505,
  Xor: 0x1506,
  Or: 0x1507,
  Nor: 0x1508,
  Equivalent: 0x1509,
  Invert: 0x150a,
  OrReverse: 0x150b,
  CopyInverted: 0x150c,
  OrInverted: 0x150d,
  Nand: 0x150e,
  Set: 0x150f,
} as const;
const OPERATIONS: ReadonlySet<number> = new Set(Object.values(LogicOp));

interface LogicTarget {
  logicOp: number;
}
/** glLogicOp. The stored operation answers queries; WebGL cannot apply it. */
export function installLogicOp(bridge: GraphicsBridge, current: () => LogicTarget): void {
  bridge.register("LogicOp", (args) => {
    const operation = args(0);
    if (OPERATIONS.has(operation)) current().logicOp = operation;
    else bridge.host.error(GL.InvalidEnum);
  });
}

/** Warns once per operation that a draw used a logic op WebGL cannot perform. */
export class LogicOpWarnings {
  private readonly reported = new Set<number>();
  constructor(private readonly diagnostic: DiagnosticSink | undefined) {}
  check(state: { readonly capabilities: ReadonlySet<number>; readonly logicOp: number }): void {
    const { logicOp } = state;
    if (!state.capabilities.has(GL.ColorLogicOp) || logicOp === LogicOp.Copy) return;
    if (this.reported.has(logicOp)) return;
    this.reported.add(logicOp);
    const name = Object.entries(LogicOp).find(([, value]) => value === logicOp)?.[0];
    this.diagnostic?.("warn", "graphics", "OpenGL ES 1 logic op unsupported; drawing as GL_COPY", {
      operation: name,
      value: logicOp,
    });
  }
}
