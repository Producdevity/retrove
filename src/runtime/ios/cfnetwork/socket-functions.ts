import { Argument } from "../objc/host";
import type { CFNetworkHost } from "./host";

type Arguments = (index: number) => number;
/** kCFSocketError, and the native socket of a CFSocket that could not be created. */
const FAILED = -1;
const DEFAULT_REGISTRY_PORT = 2454;
const PORT_MASK = 0xffff;

/**
 * CFSocket cannot be created, as when iOS has no socket to give, and socket streams fail to
 * open like every other stream: a web page has no TCP sockets.
 */
export function socketFunctions(host: CFNetworkHost): Record<string, (args: Arguments) => unknown> {
  const streamPair = async (read: number, write: number, ...kept: number[]): Promise<void> => {
    if (read) host.write(read, await host.networkStream("read", kept));
    if (write) host.write(write, await host.networkStream("write", kept));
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
    _CFSocketGetSocketFlags: () => 0,
    _CFSocketEnableCallBacks: () => undefined,
    _CFSocketDisableCallBacks: () => undefined,
    _CFSocketGetContext: () => undefined,
    _CFSocketSendData: () => FAILED,
    _CFSocketCreateWithSocketSignature: () => 0,
    _CFSocketCreateConnectedToSocketSignature: () => 0,
    ...nameRegistry(),
    _CFSocketIsValid: () => 0,
    _CFSocketInvalidate: () => undefined,
    _CFStreamCreatePairWithSocket: (a) => streamPair(a(Argument.Third), a(Argument.Fourth)),
    _CFStreamCreatePairWithSocketToHost: (a) => streamPair(a(Argument.Fourth), a(Argument.Fifth)),
    _CFStreamCreatePairWithPeerSocketSignature: (a) =>
      streamPair(a(Argument.Third), a(Argument.Fourth)),
    _CFStreamCreatePairWithSocketToCFHost: (a) =>
      streamPair(a(Argument.Fourth), a(Argument.Fifth), a(Argument.Second)),
    _CFStreamCreatePairWithSocketToNetService: (a) =>
      streamPair(a(Argument.Third), a(Argument.Fourth), a(Argument.Second)),
  };
}

/** The name server CFSocket names are kept by is another process, which does not exist here. */
function nameRegistry(): Record<string, (args: Arguments) => unknown> {
  let port = DEFAULT_REGISTRY_PORT;
  return {
    _CFSocketGetDefaultNameRegistryPortNumber: () => port,
    _CFSocketSetDefaultNameRegistryPortNumber: (a) => {
      port = a(Argument.First) & PORT_MASK;
    },
    _CFSocketRegisterValue: () => FAILED,
    _CFSocketRegisterSocketSignature: () => FAILED,
    _CFSocketUnregister: () => FAILED,
    _CFSocketCopyRegisteredValue: () => FAILED,
    _CFSocketCopyRegisteredSocketSignature: () => FAILED,
  };
}
