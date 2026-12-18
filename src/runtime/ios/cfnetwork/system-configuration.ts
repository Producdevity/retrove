import type { GuestHeap, GuestImport } from "../libc/guest-imports";

/** SCStatus codes. */
export const SystemConfigurationStatus = {
  OK: 0,
  Failed: 1001,
  InvalidArgument: 1002,
  AccessError: 1003,
  NoKey: 1004,
  KeyExists: 1005,
  Locked: 1006,
  NeedLock: 1007,
  NoStoreSession: 2001,
  NoStoreServer: 2002,
  NotifierActive: 2003,
  NoPrefsSession: 3001,
  PrefsBusy: 3002,
  NoConfigFile: 3003,
  NoLink: 3004,
  Stale: 3005,
  MaxLink: 3006,
  ReachabilityUnknown: 4001,
} as const;
const ERROR_DOMAIN = "com.apple.SystemConfiguration";
const UNKNOWN_ERROR = "Unknown error";
export const SystemConfigurationStrings: Readonly<Record<string, string>> = {
  _kCFErrorDomainSystemConfiguration: ERROR_DOMAIN,
  _kCNNetworkInfoKeySSID: "SSID",
  _kCNNetworkInfoKeyBSSID: "BSSID",
  _kCNNetworkInfoKeySSIDData: "SSIDDATA",
};
const MESSAGES: ReadonlyMap<number, string> = new Map([
  [SystemConfigurationStatus.OK, "Success"],
  [SystemConfigurationStatus.Failed, "Failed!"],
  [SystemConfigurationStatus.InvalidArgument, "Invalid argument"],
  [
    SystemConfigurationStatus.AccessError,
    "Permission denied (must be root to perform this operation)",
  ],
  [SystemConfigurationStatus.NoKey, "No such key"],
  [SystemConfigurationStatus.KeyExists, "Data associated with key already defined"],
  [SystemConfigurationStatus.Locked, "Lock already held"],
  [SystemConfigurationStatus.NeedLock, "Lock required for this operation"],
  [SystemConfigurationStatus.NoStoreSession, "Configuration daemon session not active"],
  [SystemConfigurationStatus.NoStoreServer, "Configuration daemon not (or no longer) available"],
  [SystemConfigurationStatus.NotifierActive, "Notifier is currently active"],
  [SystemConfigurationStatus.NoPrefsSession, "Preference session not active"],
  [SystemConfigurationStatus.PrefsBusy, "Preferences update currently in progress"],
  [SystemConfigurationStatus.NoConfigFile, "Configuration file not found"],
  [SystemConfigurationStatus.NoLink, "No such link"],
  [SystemConfigurationStatus.Stale, "Write attempted on stale version of object"],
  [SystemConfigurationStatus.MaxLink, "Maximum link count exceeded"],
  [SystemConfigurationStatus.ReachabilityUnknown, "Network reachability cannot be determined"],
]);

/** The status of the last SystemConfiguration call that failed, as SCError reports it. */
export class SystemConfigurationErrors {
  #last: number = SystemConfigurationStatus.OK;
  readonly #strings = new Map<number, number>();
  constructor(
    private readonly heap: Pick<GuestHeap, "string">,
    private readonly error: (code: number, domain: string) => number,
  ) {}

  set(status: number): void {
    this.#last = status;
  }

  functions(): Record<string, GuestImport> {
    return {
      _SCError: () => this.#last,
      _SCErrorString: (a) => this.#message(a(0) | 0),
      _SCCopyLastError: () => this.error(this.#last, ERROR_DOMAIN),
    };
  }

  #message(status: number): number {
    let pointer = this.#strings.get(status);
    if (pointer === undefined) {
      pointer = this.heap.string(MESSAGES.get(status) ?? UNKNOWN_ERROR);
      this.#strings.set(status, pointer);
    }
    return pointer;
  }
}

/** No Wi-Fi interface information is available to a page, so every lookup comes back empty. */
export function captiveNetworkFunctions(): Record<string, GuestImport> {
  const unavailable = () => 0;
  return {
    _CNCopySupportedInterfaces: unavailable,
    _CNCopyCurrentNetworkInfo: unavailable,
    _CNSetSupportedSSIDs: unavailable,
    _CNMarkPortalOnline: unavailable,
    _CNMarkPortalOffline: unavailable,
  };
}
