import { WORD_BYTES } from "../../abi/scalars";
import type { CoreFoundationHost } from "./types";

const Word = { Info: 1, Retain: 2, Release: 3 } as const;
const CONTEXT_WORDS = 5;

type Host = Pick<CoreFoundationHost, "read" | "write" | "callGuest">;

/** The context of a client: a version, info, and functions that retain, release and describe it. */
export class GuestContext {
  private constructor(
    private readonly host: Host,
    private readonly words: number[],
  ) {}
  static async copy(host: Host, at: number): Promise<GuestContext> {
    const words = Array.from({ length: CONTEXT_WORDS }, (_, index) =>
      at ? host.read(at + index * WORD_BYTES) : 0,
    );
    const [, info = 0, retain = 0] = words;
    if (info && retain) words[Word.Info] = await host.callGuest(retain, [info]);
    return new GuestContext(host, words);
  }
  get info(): number {
    return this.words[Word.Info] ?? 0;
  }
  write(to: number): void {
    if (to) this.words.forEach((word, index) => this.host.write(to + index * WORD_BYTES, word));
  }
  /** Lets go of the info once its owner is invalid. */
  async release(): Promise<void> {
    const { info } = this,
      release = this.words[Word.Release];
    this.words[Word.Info] = 0;
    if (info && release) await this.host.callGuest(release, [info]);
  }
}
