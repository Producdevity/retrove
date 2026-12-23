import type { HostResult } from "../../src/runtime/ios/objc/host";
import type { GuestMemory, Heap } from "../../src/runtime/memory/guest-memory";
import type { DispatchService } from "../../src/runtime/ios/objc/runtime-types";
export interface MediaFixture {
  readonly cpu: GuestMemory;
  readonly heap: Heap;
  readonly objc: {
    readonly funcs: Record<string, (a: (index: number) => number) => HostResult | Promise<HostResult>>;
    setDispatch(dispatch: DispatchService): void;
  };
  f(name: string, ...args: number[]): number | Promise<number>;
  send(self: number, selector: string, ...args: number[]): Promise<number>;
  cls(name: string): number;
  read(address: number): number;
  write(address: number, value: number): void;
  callback(handler: (...args: number[]) => number | undefined | Promise<number | undefined>): number;
  words(...values: number[]): number;
  bytes(...values: number[]): number;
  create(name: string, ...args: number[]): Promise<number>;
  constant(name: string): number;
  status(name: string, ...args: number[]): Promise<number>;
  release(pointer: number): Promise<void>;
  retains(pointer: number): number;
  get(address: number, count: number): number[];
  readWords(address: number, count: number): number[];
  str(value: string): Promise<number>;
  text(pointer: number): Promise<string>;
  array(values: readonly number[]): Promise<number>;
  list(pointer: number): Promise<number[]>;
  number(value: number): Promise<number>;
}
export function mediaFixture(
  t: { onTestFinished(finish: () => void): void },
  options?: object,
  page?: object,
): Promise<MediaFixture>;
