export const SessionClass = {
  Session: "NSURLSession",
  Configuration: "NSURLSessionConfiguration",
  Task: "NSURLSessionTask",
  Data: "NSURLSessionDataTask",
  Upload: "NSURLSessionUploadTask",
  Download: "NSURLSessionDownloadTask",
} as const;
export type TaskKind =
  | typeof SessionClass.Data
  | typeof SessionClass.Upload
  | typeof SessionClass.Download;
/** NSURLSessionTaskState. */
export const TaskState = { Running: 0, Suspended: 1, Canceling: 2, Completed: 3 } as const;
/** NSURLSessionResponseDisposition. */
export const ResponseDisposition = { Cancel: 0, Allow: 1 } as const;
/** NSURLSessionAuthChallengeDisposition. */
export const ChallengeDisposition = {
  UseCredential: 0,
  PerformDefaultHandling: 1,
  Cancel: 2,
  RejectProtectionSpace: 3,
} as const;
export const TRANSFER_SIZE_UNKNOWN = -1n;
export const NSURL_ERROR = {
  Cancelled: -999,
  UnsupportedURL: -1002,
  Offline: -1009,
  CannotDecodeRawData: -1015,
} as const;
export const DEFAULT_REQUEST_TIMEOUT = 60;
export const DEFAULT_RESOURCE_TIMEOUT = 604800;
export const DEFAULT_CONNECTIONS_PER_HOST = 4;
/** HTTPCookieAcceptPolicy: only from the main document domain. */
export const COOKIE_ACCEPT_MAIN_DOMAIN = 2;
/** SSLProtocol values for TLS 1.0 and 1.2. */
export const TLS_1_0 = 4;
export const TLS_1_2 = 8;
export const EPHEMERAL_CACHE_BYTES = 4_194_304;
