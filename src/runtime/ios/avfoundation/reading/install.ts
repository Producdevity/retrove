import type { InstallMethods } from "../../objc/deferred";
import { installVideoCompositions } from "../compositing/compositions";
import { installCompositions } from "../composition/composition";
import type { AvHost } from "../host";
import { installImageGenerator } from "../images/generator";
import { installAudioMixes } from "../mixing/audio-mix";
import type { AvRegistry } from "../state";
import { readingContext } from "./context";
import { installReaders } from "./reader";

/** Registers the methods of the classes that read and mix media. */
export const installReading =
  (host: AvHost, registry: AvRegistry): InstallMethods =>
  (sink) => {
    const context = readingContext(host, registry),
      registering = { ...context, host: { ...host, ...sink } };
    installReaders(registering);
    installAudioMixes(registering);
    installImageGenerator(registering);
    installCompositions(registering);
    installVideoCompositions(registering);
  };
