export const SaveDatabase = {
  Prefix: "ios-runtime.files:",
  Version: 1,
  LeasePrefix: "ios-runtime.open-files:",
  /** Held exclusively by a tab that caches reads, and shared by every tab once there are more. */
  CachePrefix: "ios-runtime.cached-files:",
  /** Held by the caching tab too; another tab steals it to say that the cache must go. */
  SignalPrefix: "ios-runtime.cache-signal:",
} as const;
