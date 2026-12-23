/** Sample buffers one after the other; each belongs to the caller, and zero ends them. */
export interface SampleStream {
  next(): Promise<number>;
  close(): Promise<void>;
}
