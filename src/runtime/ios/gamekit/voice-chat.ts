import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import type { ServiceHost } from "../services/host";
import { VOICE_CHAT_DOMAIN } from "./constants";
import { installEmpty } from "./failures";

const Class = { Chat: "GKVoiceChat", Service: "GKVoiceChatService" } as const;
/** GKVoiceChatServiceError values. */
const VoiceChatError = { NoRemoteConnection: 32001, InvalidCallID: 32003 } as const;

/** Voice chat needs a match with other players, which cannot exist here. */
export function installVoiceChat(host: ServiceHost): void {
  host.hostClass(Class.Chat, "NSObject");
  host.method(Class.Chat, true, "isVoIPAllowed", () => 0);
  installEmpty(host, Class.Chat, false, [
    "isActive",
    "name",
    "playerIDs",
    "volume",
    "playerStateUpdateHandler",
  ]);
  for (const name of [
    "setActive:",
    "setMute:forPlayer:",
    "setVolume:",
    "setPlayerStateUpdateHandler:",
    "start",
    "stop",
  ])
    host.method(Class.Chat, false, name, () => undefined);

  const service = host.hostClass(Class.Service, "NSObject");
  host.method(Class.Service, true, "isVoIPAllowed", () => 0);
  let shared = 0;
  host.method(Class.Service, true, "defaultVoiceChatService", () => {
    shared ||= host.alloc(service);
    return shared;
  });
  installInstanceValues(host, Class.Service, {
    words: { client: 0, remoteParticipantVolume: 0 },
    flags: { inputMeteringEnabled: 0, microphoneMuted: 0, outputMeteringEnabled: 0 },
  });
  installEmpty(host, Class.Service, false, ["inputMeterLevel", "outputMeterLevel"]);
  for (const name of [
    "denyCallID:",
    "receivedData:fromParticipantID:",
    "receivedRealTimeData:fromParticipantID:",
    "stopVoiceChatWithParticipantID:",
  ])
    host.method(Class.Service, false, name, () => undefined);
  const refuse = (pointer: number, code: number): number => {
    if (pointer) host.write(pointer, host.error(code, VOICE_CHAT_DOMAIN));
    return 0;
  };
  host.method(Class.Service, false, "acceptCallID:error:", (_self, args) =>
    refuse(args(Argument.Second), VoiceChatError.InvalidCallID),
  );
  host.method(Class.Service, false, "startVoiceChatWithParticipantID:error:", (_self, args) =>
    refuse(args(Argument.Second), VoiceChatError.NoRemoteConnection),
  );
}
