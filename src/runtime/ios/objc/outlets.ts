import type { HostResult } from "./host";
import { instanceVariable } from "./instance-variables";

interface OutletHost {
  read(pointer: number): number;
  write(pointer: number, value: number): void;
  cString(pointer: number): string;
  responds(self: number, selector: string): boolean;
  send(self: number, selector: string, args: number[]): Promise<HostResult>;
  retain(pointer: number): number;
  release(pointer: number): Promise<void>;
}
export async function connectOutlet(
  host: OutletHost,
  self: number,
  key: string,
  value: number,
): Promise<void> {
  if (!key) throw new Error("Nib outlet has no key.");
  const setter = `set${key.charAt(0).toUpperCase()}${key.slice(1)}:`;
  if (host.responds(self, setter)) {
    await host.send(self, setter, [value]);
    return;
  }
  if (!(await storeInstanceObject(host, self, key, value)))
    throw new Error("Nib outlet does not exist: " + key);
}
type InstanceHost = Pick<OutletHost, "read" | "write" | "cString" | "retain" | "release">;
/** Stores an object in the instance variable named `key` or `_key`; false when there is none. */
export async function storeInstanceObject(
  host: InstanceHost,
  self: number,
  key: string,
  value: number,
): Promise<boolean> {
  const found = instanceVariable(host, self, [key, `_${key}`]);
  if (!found) return false;
  const { name, offset, type } = found;
  if (!type.startsWith("@")) throw new Error("Instance variable does not hold an object: " + name);
  const previous = host.read(self + offset);
  host.write(self + offset, value && host.retain(value));
  if (previous) await host.release(previous);
  return true;
}
