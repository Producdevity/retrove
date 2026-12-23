export const PeerClass = {
  Peer: "MCPeerID",
  Session: "MCSession",
  Advertiser: "MCNearbyServiceAdvertiser",
  Browser: "MCNearbyServiceBrowser",
  Assistant: "MCAdvertiserAssistant",
  Controller: "MCBrowserViewController",
} as const;
export const ERROR_DOMAIN = "MCErrorDomain";
/** MCErrorCode values. */
export const PeerError = { NotConnected: 1, InvalidParameter: 2, Unavailable: 6 } as const;
export const PeerLimit = { Minimum: 2, Maximum: 8 } as const;
