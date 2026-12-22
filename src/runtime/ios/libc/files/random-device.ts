import type { GuestMemory } from "../../../memory/guest-memory";
import type { DescriptorDevice } from "./types";

const PATHS: readonly string[] = ["/dev/random", "/dev/urandom"];
/** The most bytes Web Crypto fills at once. */
const FILL_LIMIT = 65536;

/** /dev/random and /dev/urandom, which never block or end on iOS. */
export class RandomDevice implements DescriptorDevice {
  constructor(private readonly memory: GuestMemory) {}
  static names(path: string): boolean {
    return PATHS.includes(path);
  }
  read(pointer: number, count: number): number {
    for (let done = 0; done < count; done += FILL_LIMIT) {
      const bytes = new Uint8Array(Math.min(FILL_LIMIT, count - done));
      this.memory.write(pointer + done, crypto.getRandomValues(bytes));
    }
    return count;
  }
  /** Bytes written would only stir the generator. */
  write(_pointer: number, count: number): number {
    return count;
  }
  close(): void {}
}
