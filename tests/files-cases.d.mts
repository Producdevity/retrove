import type { FileImports } from "../src/runtime/ios/libc/files";
import type { SaveStorage } from "../src/runtime/storage/save-storage";
export interface FileFixture {
  readonly files: FileImports;
  readonly heap: { zero(bytes: number): number; string(value: string): number };
  readonly cpu: {
    read(pointer: number, length: number): Uint8Array;
    write(pointer: number, bytes: Uint8Array): void;
  };
  readonly call: (name: string, ...args: number[]) => Promise<number>;
  readonly errno: () => number;
}
export function fixture(namespace: string, storage: SaveStorage): FileFixture;
export function writeSave(namespace: string, storage: SaveStorage): Promise<void>;
export function verifySave(namespace: string, storage: SaveStorage): Promise<void>;
export function isolated(namespace: string, storage: SaveStorage): Promise<void>;
