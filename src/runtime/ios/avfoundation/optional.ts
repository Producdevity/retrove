import { download, unlessOffline } from "../frameworks/download";
import type { AvHost } from "./host";

/** Answers with code that is loaded when it is first needed; without it the app gets `old`. */
export const optional = <Code, Result>(
  host: Pick<AvHost, "note">,
  load: () => Promise<Code>,
  run: (code: Code) => Result | Promise<Result>,
  old: () => Result,
): Promise<Result> =>
  unlessOffline(
    async () => run(await download("a part of AVFoundation", load)),
    (error) => {
      host.note("An answer is left empty because its code could not be loaded", String(error));
      return old();
    },
  );
