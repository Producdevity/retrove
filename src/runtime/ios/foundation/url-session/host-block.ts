import type { GuestArguments } from "../../objc/host";
import { BlockField, BlockFlag } from "../../threads/block-runtime";
import type { FoundationContext } from "../host/types";

const BLOCK_BYTES = 20;
const DESCRIPTOR_BYTES = 8;
const DESCRIPTOR_SIZE = 4;
type BlockHandler = (args: GuestArguments) => void | Promise<void>;
const GLOBAL_BLOCK = "NSGlobalBlock";

export interface BlockHost {
  readonly hostGate?:
    | ((
        info: { name: string; library: string },
        handler: (args: GuestArguments) => Promise<number>,
      ) => number)
    | undefined;
  readonly heap: { zero(bytes: number): number; free(address: number): void };
  readonly names: ReadonlyMap<string, number>;
  readonly write: (address: number, value: number) => void;
}

/** Global blocks whose invoke function is a host gate: guest delegates call them like any block. */
export class HostBlocks {
  private readonly handlers = new Map<number, BlockHandler>();
  private gate = 0;
  private descriptor = 0;
  constructor(
    private readonly ctx: BlockHost,
    private readonly name = "NSURLSession block",
  ) {}

  create(handler: BlockHandler): number {
    const { hostGate, heap, names } = this.ctx;
    if (!hostGate) throw new Error("Host blocks are unavailable");
    this.gate ||= hostGate({ name: this.name, library: "Foundation" }, async (args) => {
      await this.handlers.get(args(0))?.(args);
      return 0;
    });
    if (!this.descriptor) {
      this.descriptor = heap.zero(DESCRIPTOR_BYTES);
      this.ctx.write(this.descriptor + DESCRIPTOR_SIZE, BLOCK_BYTES);
    }
    const block = heap.zero(BLOCK_BYTES);
    this.ctx.write(block, names.get(GLOBAL_BLOCK) ?? 0);
    this.ctx.write(block + BlockField.Flags, BlockFlag.Global);
    this.ctx.write(block + BlockField.Invoke, this.gate);
    this.ctx.write(block + BlockField.Descriptor, this.descriptor);
    this.handlers.set(block, handler);
    return block;
  }
  free(block: number): void {
    if (this.handlers.delete(block)) this.ctx.heap.free(block);
  }
}

export function requireDispatch(
  ctx: FoundationContext,
): NonNullable<ReturnType<FoundationContext["getDispatch"]>> {
  const dispatch = ctx.getDispatch();
  if (!dispatch) throw new Error("Dispatch services are unavailable");
  return dispatch;
}
