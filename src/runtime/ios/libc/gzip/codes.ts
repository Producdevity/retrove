export const ZCode = {
  Ok: 0,
  StreamEnd: 1,
  NeedDict: 2,
  Errno: -1,
  StreamError: -2,
  DataError: -3,
  MemError: -4,
  BufError: -5,
} as const;
export const Flush = { None: 0, Partial: 1, Sync: 2, Full: 3, Finish: 4, Block: 5 } as const;
export const Whence = { Set: 0, Current: 1, End: 2 } as const;
export const GZIP_WINDOW_BITS = 31;
export const DEFLATED = 8;
export const MEM_LEVEL = 8;
export const DEFAULT_LEVEL = -1;
export const DEFAULT_STRATEGY = 0;
export const MAX_LEVEL = 9;
export const MAX_STRATEGY = 4;
export const DEFAULT_BUFFER_BYTES = 8192;
/** Descriptor traffic is batched into chunks at least this large. */
export const MIN_CHUNK_BYTES = 65_536;
export const INT_MAX = 0x7fff_ffff;
export const NEWLINE = 0x0a;
export const BYTE_MASK = 0xff;
export const MAX_BUFFER_BYTES = 0x3fff_ffff;

export interface Failure {
  readonly code: number;
  readonly message: string;
}
