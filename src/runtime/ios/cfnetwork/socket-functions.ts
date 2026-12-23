import { Argument } from "../objc/host";
import type { CFNetworkHost } from "./host";
import type { OfflineStreams } from "./streams";

type Arguments = (index: number) => number;
/** kCFSocketError, and the native socket of a CFSocket that could not be created. */
const FAILED = -1;

/**
 * CFSocket cannot be created, as when iOS has no socket to give, and socket streams fail to
 * open like every other stream: a web page has no TCP sockets.
 */
export function socketFunctions(
  host: CFNetworkHost,
  streams: OfflineStreams,
): Record<string, (args: Arguments) => unknown> {
  const streamPair = (read: number, write: number) => {
    for (const destination of [read, write])
      if (destination) host.write(destination, streams.create([]));
  };
  return {
    _CFSocketCreate: () => 0,
    _CFSocketCreateWithNative: () => 0,
    _CFSocketCreateRunLoopSource: () => 0,
    _CFSocketCopyAddress: () => 0,
    _CFSocketCopyPeerAddress: () => 0,
    _CFSocketGetNative: () => FAILED,
    _CFSocketSetAddress: () => FAILED,
    _CFSocketConnectToAddress: () => FAILED,
    _CFSocketSetSocketFlags: () => undefined,
    _CFSocketIsValid: () => 0,
    _CFSocketInvalidate: () => undefined,
    _CFStreamCreatePairWithSocket: (a) => streamPair(a(Argument.Third), a(Argument.Fourth)),
    _CFStreamCreatePairWithSocketToHost: (a) =>
      streamPair(a(Argument.Fourth), a(Argument.Fourth + 1)),
  };
}
