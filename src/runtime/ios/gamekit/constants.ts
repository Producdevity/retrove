export const GAME_KIT_DOMAIN = "GKErrorDomain";
export const SESSION_DOMAIN = "com.apple.gamekit.GKSessionErrorDomain";
export const VOICE_CHAT_DOMAIN = "GKVoiceChatServiceErrorDomain";
/** GKErrorCode values: no Game Center account is ever signed in. */
export const GKError = { Cancelled: 2, NotAuthenticated: 6 } as const;
/** GKSessionError values for a peer-to-peer session that cannot be enabled. */
export const SessionError = {
  PeerNotFound: 30501,
  NotConnected: 30508,
  CannotEnable: 30509,
} as const;

/** The NSString constants GameKit exports. */
export const GameKitSymbols: Readonly<Record<string, string>> = {
  _GKSessionErrorDomain: SESSION_DOMAIN,
  _GKVoiceChatServiceErrorDomain: VOICE_CHAT_DOMAIN,
};
/** NSTimeInterval constants: one week by default, and -1 for no timeout. */
export const GameKitIntervals: Readonly<Record<string, number>> = {
  _GKTurnTimeoutDefault: 604800,
  _GKTurnTimeoutNone: -1,
  _GKExchangeTimeoutDefault: 0,
  _GKExchangeTimeoutNone: -1,
};
