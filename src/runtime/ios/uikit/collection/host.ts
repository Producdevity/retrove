import type { UIKitHost } from "../host";

export interface CollectionHost extends UIKitHost {
  classNamed(name: string): number;
  /** The host method a class has for a selector now, for one that extends it. */
  implementation(className: string, selector: string): (self: number) => unknown;
  responds(pointer: number, selector: string): boolean;
  parent(pointer: number): number;
  touchPoint(touches: number, view: number): readonly [number, number] | undefined;
  /** An autoreleased NSArray that retains `values`. */
  array(values: readonly number[]): number;
  /** The objects of an NSArray. */
  items(array: number): readonly number[];
  screenSize(): readonly [number, number];
  /** Calls a guest block with its arguments after the block pointer. */
  callBlock(block: number, args: number[]): Promise<unknown>;
  /** UIView's initWithCoder:, for subclasses that decode more keys. */
  decodeView(self: number, coder: number): Promise<number>;
  /** Sends a message whose result is a structure and returns that structure's words. */
  sendStructure(
    self: number,
    selector: string,
    args: number[],
    words: number,
  ): Promise<readonly number[]>;
}
