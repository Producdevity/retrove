import { doubleBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { BLOCK_INVOKE_OFFSET } from "../host/constants";
import { currentThread } from "../host/current-thread";
import type { FoundationContext } from "../host/types";
import { requireDispatch } from "../url-session/host-block";
import { ProgressTree, type ProgressEntry } from "./tree";
import { swapEntry } from "../../objc/swap-held";

const PROGRESS = "NSProgress";
const WORD_BITS = 32n;
const WIDE_BITS = 64;
const PERCENT = 100;
const FIELDS = [
  ["kind", "kind", "setKind:"],
  ["description", "localizedDescription", "setLocalizedDescription:"],
  ["additional", "localizedAdditionalDescription", "setLocalizedAdditionalDescription:"],
  ["cancellation", "cancellationHandler", "setCancellationHandler:"],
  ["pausing", "pausingHandler", "setPausingHandler:"],
] as const;
type Field = (typeof FIELDS)[number][0];
const BLOCK_FIELDS: readonly Field[] = ["cancellation", "pausing"];
const wide = (args: (index: number) => number, index: number): bigint =>
  BigInt.asIntN(WIDE_BITS, BigInt(args(index)) | (BigInt(args(index + 1)) << WORD_BITS));

interface Record {
  fields: Map<Field, number>;
  info: Map<string, [number, number]>;
}
interface Pending {
  progress: number;
  units: bigint;
  consumed: boolean;
}

class Progresses {
  private readonly tree = new ProgressTree();
  private readonly records = new Map<number, Record>();
  /** The current progress of each thread, and those before it. */
  private readonly stacks = new Map<number, Pending[]>();
  constructor(private readonly ctx: FoundationContext) {}

  private get thread(): number {
    return currentThread(this.ctx);
  }
  private get stack(): readonly Pending[] {
    return this.stacks.get(this.thread) ?? [];
  }
  private entry(self: number): ProgressEntry {
    return this.tree.get(self) ?? this.tree.add(self);
  }
  private record(self: number): Record {
    let found = this.records.get(self);
    if (!found) this.records.set(self, (found = { fields: new Map(), info: new Map() }));
    return found;
  }
  /** Sends will/didChange for fractionCompleted around a change, to every progress it reaches. */
  private async changing(self: number, change: () => number[] | void): Promise<void> {
    const reached = this.tree.ancestors(self);
    const key = this.ctx.string("fractionCompleted");
    for (const pointer of reached)
      await this.ctx.send(pointer, "willChangeValueForKey:", [key], true);
    const extra = change();
    for (const pointer of [...reached, ...(extra ?? [])])
      await this.ctx.send(pointer, "didChangeValueForKey:", [key], true);
  }
  private async store(self: number, field: Field, value: number): Promise<void> {
    let kept = value;
    if (value) {
      kept = BLOCK_FIELDS.includes(field)
        ? await requireDispatch(this.ctx).copy(value)
        : await this.ctx.send(value, "copy").then((copy) => Number(copy));
    }
    await swapEntry(this.record(self).fields, field, kept, (old) => this.release(field, old));
  }
  private async release(field: Field, pointer: number): Promise<void> {
    if (BLOCK_FIELDS.includes(field)) await requireDispatch(this.ctx).release(pointer);
    else await this.ctx.release(pointer);
  }
  private field(self: number, field: Field): number {
    return this.records.get(self)?.fields.get(field) ?? 0;
  }
  private async invoke(pointer: number, field: Field): Promise<void> {
    const block = this.field(pointer, field);
    if (block) await this.ctx.callBlock(this.ctx.read(block + BLOCK_INVOKE_OFFSET), [block]);
  }
  private async setFlag(self: number, flag: "cancelled" | "paused", field: Field): Promise<void> {
    for (const pointer of this.tree.mark(self, flag, true)) await this.invoke(pointer, field);
  }
  private create(self: number, parent: number): number {
    this.tree.add(self);
    const top = this.stack.at(-1);
    if (parent && top && top.progress === parent && !top.consumed) {
      top.consumed = true;
      this.tree.attach(self, parent, top.units);
    }
    return self;
  }
  private description(self: number): string {
    const text = this.field(self, "description");
    if (text) return this.ctx.text(text);
    const entry = this.entry(self);
    if (this.tree.isIndeterminate(entry)) return "";
    return `${Math.floor(this.tree.fraction(entry) * PERCENT)}% completed`;
  }
  private installFactories(): void {
    const { method } = this.ctx;
    method(PROGRESS, true, "currentProgress", () => this.stack.at(-1)?.progress ?? 0);
    method(PROGRESS, true, "progressWithTotalUnitCount:", (cls, args) => {
      const pointer = this.ctx.alloc(cls);
      this.create(pointer, this.stack.at(-1)?.progress ?? 0);
      this.entry(pointer).total = wide(args, Argument.First);
      return this.ctx.autorelease(pointer);
    });
    method(PROGRESS, false, "initWithParent:userInfo:", async (self, args) => {
      this.create(self, args(Argument.First));
      const info = args(Argument.Second);
      if (info)
        for (const [key, value] of this.ctx.h.entries(info)) await this.setInfo(self, key, value);
      return self;
    });
    method(PROGRESS, false, "becomeCurrentWithPendingUnitCount:", (self, args) => {
      const units = wide(args, Argument.First);
      this.stacks.set(this.thread, [...this.stack, { progress: self, units, consumed: false }]);
    });
    method(PROGRESS, false, "resignCurrent", (self) => {
      const { stack } = this,
        at = stack.map((item) => item.progress).lastIndexOf(self),
        left = stack.filter((_, index) => index !== at);
      if (left.length) this.stacks.set(this.thread, left);
      else this.stacks.delete(this.thread);
    });
  }
  private async setInfo(self: number, key: number, value: number): Promise<void> {
    const { info } = this.record(self);
    const name = this.ctx.text(key);
    const old = info.get(name);
    if (value) info.set(name, [this.ctx.retain(key), this.ctx.retain(value)]);
    else info.delete(name);
    for (const pointer of old ?? []) await this.ctx.release(pointer);
  }
  private installCounts(): void {
    const { method } = this.ctx;
    method(PROGRESS, false, "totalUnitCount", (self) => this.entry(self).total);
    method(PROGRESS, false, "completedUnitCount", (self) => this.entry(self).completed);
    method(PROGRESS, false, "setTotalUnitCount:", (self, args) =>
      this.changing(self, () => {
        this.entry(self).total = wide(args, Argument.First);
        return this.tree.settle(self);
      }),
    );
    method(PROGRESS, false, "setCompletedUnitCount:", (self, args) =>
      this.changing(self, () => {
        this.entry(self).completed = wide(args, Argument.First);
        return this.tree.settle(self);
      }),
    );
    method(PROGRESS, false, "fractionCompleted", (self) =>
      doubleBits(this.tree.fraction(this.entry(self))),
    );
    method(PROGRESS, false, "isIndeterminate", (self) =>
      this.tree.isIndeterminate(this.entry(self)) ? 1 : 0,
    );
    method(PROGRESS, false, "isFinished", (self) =>
      this.tree.isFinished(this.entry(self)) ? 1 : 0,
    );
  }
  private installState(): void {
    const { method } = this.ctx;
    method(PROGRESS, false, "isCancellable", (self) => (this.entry(self).cancellable ? 1 : 0));
    method(PROGRESS, false, "isPausable", (self) => (this.entry(self).pausable ? 1 : 0));
    method(PROGRESS, false, "isCancelled", (self) => (this.entry(self).cancelled ? 1 : 0));
    method(PROGRESS, false, "isPaused", (self) => (this.entry(self).paused ? 1 : 0));
    method(PROGRESS, false, "setCancellable:", (self, args) => {
      this.entry(self).cancellable = !!args(Argument.First);
    });
    method(PROGRESS, false, "setPausable:", (self, args) => {
      this.entry(self).pausable = !!args(Argument.First);
    });
    method(PROGRESS, false, "cancel", (self) => this.setFlag(self, "cancelled", "cancellation"));
    method(PROGRESS, false, "pause", (self) => this.setFlag(self, "paused", "pausing"));
  }
  private installObjects(): void {
    const { method } = this.ctx;
    for (const [field, getter, setter] of FIELDS) {
      if (field !== "description" && field !== "additional")
        method(PROGRESS, false, getter, (self) => this.field(self, field));
      method(PROGRESS, false, setter, (self, args) =>
        this.store(self, field, args(Argument.First)),
      );
    }
    method(
      PROGRESS,
      false,
      "localizedDescription",
      (self) =>
        this.field(self, "description") ||
        this.ctx.autorelease(this.ctx.string(this.description(self))),
    );
    method(
      PROGRESS,
      false,
      "localizedAdditionalDescription",
      (self) => this.field(self, "additional") || this.ctx.autorelease(this.ctx.string("")),
    );
    method(PROGRESS, false, "setUserInfoObject:forKey:", (self, args) =>
      this.setInfo(self, args(Argument.Second), args(Argument.First)),
    );
    method(PROGRESS, false, "userInfo", (self) =>
      this.ctx.autorelease(
        this.ctx.h.dictionary(
          this.ctx.h.classPointer("NSDictionary"),
          this.record(self).info.values(),
        ),
      ),
    );
  }
  private installLifecycle(): void {
    this.ctx.method(PROGRESS, false, "dealloc", async (self) => {
      const record = this.records.get(self);
      this.tree.detach(self);
      for (const child of this.tree.get(self)?.children ?? []) this.tree.detach(child);
      this.tree.entries.delete(self);
      this.records.delete(self);
      for (const [field, pointer] of record?.fields ?? []) await this.release(field, pointer);
      for (const [key, value] of record?.info.values() ?? []) {
        await this.ctx.release(key);
        await this.ctx.release(value);
      }
      this.ctx.destroy(self);
    });
  }
  install(): void {
    this.ctx.hostClass(PROGRESS, "NSObject");
    this.ctx.threads?.onExit?.((thread) => void this.stacks.delete(thread));
    this.installFactories();
    this.installCounts();
    this.installState();
    this.installObjects();
    this.installLifecycle();
  }
}
export function installProgress(ctx: FoundationContext): void {
  new Progresses(ctx).install();
}
