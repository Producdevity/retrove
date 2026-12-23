import type { FrameworkExports, FrameworkHost } from "../frameworks/framework";
import { contentFunctions, contentTable } from "./content-functions";
import { documentFunctions } from "./document-functions";
import { containerFunctions, valueFunctions } from "./object-functions";
import { pageFunctions } from "./page-functions";
import { PdfRuntime } from "./runtime";
import { scannerFunctions } from "./scanner-functions";

/** Reading, drawing and writing PDF documents. */
export function install(host: FrameworkHost): FrameworkExports {
  const runtime = new PdfRuntime(host),
    contents = contentTable(runtime);
  return {
    functions: {
      ...documentFunctions(runtime),
      ...containerFunctions(runtime),
      ...valueFunctions(runtime),
      ...pageFunctions(runtime),
      ...contentFunctions(runtime, contents),
      ...scannerFunctions(runtime, contents),
    },
  };
}
