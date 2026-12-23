/** Bytes per message and per read; every write holds only a few of these in memory. */
export const CHUNK_BYTES = 1_048_576;

export const FileMessage = {
  Open: "open",
  Bytes: "bytes",
  Blob: "blob",
  Finish: "finish",
  Stop: "stop",
  Ready: "ready",
  Opened: "opened",
  Written: "written",
  Done: "done",
  Failed: "failed",
} as const;
interface Numbered {
  /** The write this message belongs to. */
  readonly id: number;
}
export type FileRequest = Numbered &
  (
    | { readonly type: typeof FileMessage.Open; readonly path: readonly string[] }
    | {
        readonly type: typeof FileMessage.Bytes;
        readonly buffer: ArrayBuffer;
        readonly length: number;
      }
    /** Writes the whole Blob and finishes. */
    | { readonly type: typeof FileMessage.Blob; readonly blob: Blob }
    | { readonly type: typeof FileMessage.Finish }
    | { readonly type: typeof FileMessage.Stop }
  );
export interface FileError {
  readonly exception: boolean;
  readonly name: string;
  readonly message: string;
}
export type FileResponse =
  | { readonly type: typeof FileMessage.Ready; readonly supported: boolean }
  | (Numbered &
      (
        | { readonly type: typeof FileMessage.Opened }
        | {
            readonly type: typeof FileMessage.Written;
            /** Everything written so far. */
            readonly total: number;
            /** The buffer that carried the bytes, for the next ones. */
            readonly buffer?: ArrayBuffer;
          }
        | { readonly type: typeof FileMessage.Done; readonly total: number }
        /** The file is closed, and may hold a part of its contents. */
        | { readonly type: typeof FileMessage.Failed; readonly error: FileError }
      ));

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
export function isFileRequest(value: unknown): value is FileRequest {
  if (!record(value) || typeof value.id !== "number") return false;
  switch (value.type) {
    case FileMessage.Open:
      return Array.isArray(value.path) && value.path.every((name) => typeof name === "string");
    case FileMessage.Bytes:
      return value.buffer instanceof ArrayBuffer && typeof value.length === "number";
    case FileMessage.Blob:
      return value.blob instanceof Blob;
    default:
      return value.type === FileMessage.Finish || value.type === FileMessage.Stop;
  }
}
export function isFileResponse(value: unknown): value is FileResponse {
  if (!record(value)) return false;
  if (value.type === FileMessage.Ready) return typeof value.supported === "boolean";
  if (typeof value.id !== "number") return false;
  switch (value.type) {
    case FileMessage.Opened:
      return true;
    case FileMessage.Written:
    case FileMessage.Done:
      return typeof value.total === "number";
    case FileMessage.Failed:
      return (
        record(value.error) &&
        typeof value.error.exception === "boolean" &&
        typeof value.error.name === "string" &&
        typeof value.error.message === "string"
      );
    default:
      return false;
  }
}

/** Error objects can lose their name on the way between threads. */
export function describeError(error: unknown): FileError {
  if (!(error instanceof Error)) return { exception: false, name: "Error", message: String(error) };
  const { name, message } = error;
  return { exception: error instanceof DOMException, name, message };
}
export function restoreError({ exception, name, message }: FileError): Error {
  return exception ? new DOMException(message, name) : Object.assign(new Error(message), { name });
}
/** Someone else is writing the file. */
export function isLocked(error: unknown): boolean {
  return error instanceof DOMException && error.name === "NoModificationAllowedError";
}
