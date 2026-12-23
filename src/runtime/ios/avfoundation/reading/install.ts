import { installTimeCoding } from "../coding/time-coding";
import { installTimedMetadata } from "../metadata/timed-metadata";
import { installMetadataFilters } from "../metadata/filters";
import { installMetadataGroups } from "../metadata/groups";
import { installMetadataItems } from "../metadata/items";
import { installExportSessions } from "../exporting/session";
import { installSettingsAssistant } from "../exporting/settings-assistant";
import type { InstallMethods } from "../../frameworks/deferred";
import { installVideoCompositions } from "../compositing/compositions";
import { installCompositions } from "../composition/composition";
import type { AvHost } from "../host";
import { installImageGenerator } from "../images/generator";
import { installAudioMixes } from "../mixing/audio-mix";
import { installLogs } from "../logs/item-log";
import { installItemOutputs } from "../outputs/item-outputs";
import { installSelections } from "../selection/selection";
import { installWriters } from "../writing/writer";
import type { AvRegistry } from "../state";
import { readingContext } from "./context";
import { installReaders } from "./reader";

/** Registers the methods of the classes that read, mix and write media. */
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
    installItemOutputs(registering);
    installSelections(registering);
    installLogs(registering);
    installMetadataItems(registering);
    installMetadataFilters(registering);
    installMetadataGroups(registering);
    installTimedMetadata(registering);
    installTimeCoding(registering);
    installWriters(registering);
    installExportSessions(registering);
    installSettingsAssistant(registering);
  };
