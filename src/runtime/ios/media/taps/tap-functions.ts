import { WORD_BYTES } from "../../abi/scalars";
import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { MediaHost } from "../objects/media-host";
import { mediaSubTypeName, mediaTypeName } from "./media-names";
import { TapFlag, TapStatus } from "./processing-taps";
import type { ProcessingTaps } from "./processing-taps";

/** The words of MTAudioProcessingTapCallbacks. */
const CallbackWord = {
  Version: 0,
  ClientInfo: 1,
  Init: 2,
  Finalize: 3,
  Prepare: 4,
  Unprepare: 5,
  Process: 6,
} as const;

/** The MediaToolbox functions. */
export function tapFunctions(
  host: MediaHost,
  taps: ProcessingTaps,
): Record<string, CoreFoundationFunction> {
  const named = (name: string | undefined): number => (name ? host.makeString(name) : 0);
  return {
    _MTAudioProcessingTapCreate: async (a) => {
      const [allocator, address, flags, result] = [
        a(0),
        a(Argument.Second),
        a(Argument.Third),
        a(Argument.Fourth),
      ];
      const word = (index: number) => host.read(address + index * WORD_BYTES);
      if (!address || !result || (flags !== TapFlag.PreEffects && flags !== TapFlag.PostEffects))
        return TapStatus.InvalidArgument;
      if (word(CallbackWord.Version) || !word(CallbackWord.Process))
        return TapStatus.InvalidArgument;
      if (allocatorDenied(host, allocator)) return TapStatus.InvalidArgument;
      const callbacks = {
        clientInfo: word(CallbackWord.ClientInfo),
        init: word(CallbackWord.Init),
        finalize: word(CallbackWord.Finalize),
        prepare: word(CallbackWord.Prepare),
        unprepare: word(CallbackWord.Unprepare),
        process: word(CallbackWord.Process),
      };
      host.write(result, await taps.create(callbacks, flags));
      return TapStatus.Ok;
    },
    _MTAudioProcessingTapGetStorage: (a) => taps.storage(a(0)),
    _MTAudioProcessingTapGetSourceAudio: (a) =>
      taps.sourceAudio(a(0), a(1) | 0, {
        list: a(Argument.Third),
        flags: a(Argument.Fourth),
        range: a(Argument.Fifth),
        frames: a(Argument.Sixth),
      }),
    _MTCopyLocalizedNameForMediaType: (a) => named(mediaTypeName(a(0))),
    _MTCopyLocalizedNameForMediaSubType: (a) => named(mediaSubTypeName(a(0), a(1))),
  };
}
