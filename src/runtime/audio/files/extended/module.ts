import type { ToolboxFunctions, ToolboxHost } from "../../toolbox/host";
import { audioFileInfo } from "../info/functions";
import { extendedWriting } from "./functions";

export const fileFunctions = (host: ToolboxHost): ToolboxFunctions => ({
  ...extendedWriting(host),
  ...audioFileInfo(host),
});
