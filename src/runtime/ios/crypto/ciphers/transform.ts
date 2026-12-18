export interface FinalResult {
  /** A CryptoStatus value; the output is meaningful only when it is zero. */
  readonly status: number;
  readonly output: Uint8Array;
}

/** One CCCryptor's running operation. */
export interface Transform {
  /** The most output that update plus final of this much input can produce. */
  outputLength(input: number, final: boolean): number;
  /** Exactly how many bytes update would return for this input. */
  updateLength(input: number): number;
  update(input: Uint8Array): Uint8Array;
  /** Computes the closing output without changing state. */
  peekFinal(): FinalResult;
  /** Drops buffered data after a successful final. */
  settle(): void;
  reset(iv: Uint8Array): void;
}
