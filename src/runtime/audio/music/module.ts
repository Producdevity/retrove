import type { ToolboxFunctions, ToolboxHost } from "../toolbox/host";
import { soundBankFunctions } from "./bank/functions";
import { deviceFunctions } from "./device-functions";
import { musicFileFunctions } from "./file-functions";
import { MusicObjects } from "./host";
import { iteratorFunctions } from "./iterator-functions";
import { playerFunctions } from "./player-functions";
import { sequenceFunctions } from "./sequence-functions";
import { showFunctions } from "./show";
import { trackFunctions } from "./track-functions";

/** MusicPlayer.h, MusicDevice.h and CAShow. */
export function musicFunctions(host: ToolboxHost): ToolboxFunctions {
  const objects = new MusicObjects(host);
  return {
    ...sequenceFunctions(objects),
    ...trackFunctions(objects),
    ...iteratorFunctions(objects),
    ...playerFunctions(objects),
    ...musicFileFunctions(objects),
    ...soundBankFunctions(host),
    ...deviceFunctions(host),
    ...showFunctions(objects),
  };
}
