interface SymbolLocation {
  readonly name: string;
  readonly offset: number;
}
interface Sample {
  readonly thread: number;
  readonly symbol: string;
  readonly address: number;
  samples: number;
}
const HEXADECIMAL = 16;
const SNAPSHOT_LIMIT = 12;
export const ExecutionMetricLimit = { Samples: 4096 };
export class ExecutionMetrics {
  /** Samples by thread and then address. */
  private readonly samples = new Map<number, Map<number, Sample>>();
  private readonly recent: Sample[] = [];
  private cursor = 0;
  sample(thread: number, pc: number, symbol?: SymbolLocation): void {
    const address = symbol ? pc - symbol.offset : pc,
      expired = this.recent[this.cursor];
    if (expired && --expired.samples === 0) {
      const addresses = this.samples.get(expired.thread);
      addresses?.delete(expired.address);
      if (!addresses?.size) this.samples.delete(expired.thread);
    }
    let addresses = this.samples.get(thread);
    if (!addresses) {
      addresses = new Map<number, Sample>();
      this.samples.set(thread, addresses);
    }
    let sample = addresses.get(address);
    if (sample) sample.samples++;
    else {
      const name = symbol?.name ?? `0x${address.toString(HEXADECIMAL)}`;
      sample = { thread, symbol: name, address, samples: 1 };
      addresses.set(address, sample);
    }
    this.recent[this.cursor] = sample;
    this.cursor = (this.cursor + 1) % ExecutionMetricLimit.Samples;
  }
  get sampleCount(): number {
    return this.recent.length;
  }
  snapshot(): ReadonlyArray<Readonly<Sample>> {
    return [...this.samples.values()]
      .flatMap((addresses) => [...addresses.values()])
      .sort((left, right) => right.samples - left.samples)
      .slice(0, SNAPSHOT_LIMIT)
      .map((sample) => ({ ...sample }));
  }
}
