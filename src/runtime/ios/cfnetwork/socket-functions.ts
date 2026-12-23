import { Argument } from "../objc/host";
import type { CFNetworkHost } from "./host";

type Arguments = (index: number) => number;
/** kCFSocketError, and the native socket of a CFSocket that could not be created. */
const FAILED = -1;

/**
 * CFSocket cannot be created, as when iOS has no socket to give, and socket streams fail to
 * open like every other stream: a web page has no TCP sockets.
 */
export function socketFunctions(host: CFNetworkHost): Record<string, (args: Arguments) => unknown> {
  const streamPair = async (read: number, write: number): Promise<void> => {
    if (read) host.write(read, await host.networkStream("read"));
    if (write) host.write(write, await host.networkStream("write"));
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
