import { TRANSFER_SIZE_UNKNOWN } from "./url-session/constants";

/** Exported NSString constants of the session, progress, undo and transformer APIs; each holds its own name. */
export const SERVICE_SELF_NAMED = [
  "NSURLSessionDownloadTaskResumeData",
  "NSProgressEstimatedTimeRemainingKey",
  "NSProgressFileCompletedCountKey",
  "NSProgressFileOperationKindCopying",
  "NSProgressFileOperationKindDecompressingAfterDownloading",
  "NSProgressFileOperationKindDownloading",
  "NSProgressFileOperationKindKey",
  "NSProgressFileOperationKindReceiving",
  "NSProgressFileTotalCountKey",
  "NSProgressFileURLKey",
  "NSProgressKindFile",
  "NSProgressThroughputKey",
  "NSUndoManagerCheckpointNotification",
  "NSUndoManagerDidCloseUndoGroupNotification",
  "NSUndoManagerDidOpenUndoGroupNotification",
  "NSUndoManagerDidRedoChangeNotification",
  "NSUndoManagerDidUndoChangeNotification",
  "NSUndoManagerGroupIsDiscardableKey",
  "NSUndoManagerWillCloseUndoGroupNotification",
  "NSUndoManagerWillRedoChangeNotification",
  "NSUndoManagerWillUndoChangeNotification",
  "NSIsNilTransformerName",
  "NSIsNotNilTransformerName",
  "NSNegateBooleanTransformerName",
  "NSUnarchiveFromDataTransformerName",
  "NSKeyedUnarchiveFromDataTransformerName",
  "NSDecimalNumberDivideByZeroException",
  "NSDecimalNumberExactnessException",
  "NSDecimalNumberOverflowException",
  "NSDecimalNumberUnderflowException",
] as const;
/** Exported 64 bit integer constants. */
export const LONG_CONSTANTS = new Map<string, bigint>([
  ["_NSURLSessionTransferSizeUnknown", TRANSFER_SIZE_UNKNOWN],
]);
