import { CdClass } from "../constants";
import { reporting } from "../errors";
import { inconsistent } from "../host";
import { withKeepAlive } from "../keep-alive";
import { Argument, type HostResult } from "../../objc/host";
import { hasChanges, type ContextState } from "../object/state";
import type { Contexts } from "./contexts";
import type { ParentSave } from "./parent";
import type { ContextQueues } from "./queues";
import type { Saving, Written } from "./saving";

export interface SaveParts {
  readonly contexts: Contexts;
  readonly saving: Saving;
  readonly parents: ParentSave;
  readonly queues: ContextQueues;
}
/** save:, whose thread may have to wait for the queue of the parent context. */
export function installSave({ contexts, saving, parents, queues }: SaveParts): void {
  const { host } = contexts.objects;
  const finish = async (context: ContextState, written: Promise<Written>): Promise<number> => {
    await saving.finish(context, await written);
    return 1;
  };
  host.method(CdClass.Context, false, "save:", (self, args) => {
    const context = contexts.table.of(self),
      { parent } = context,
      error = args(Argument.First);
    if (!parent && !context.coordinator && hasChanges(context))
      throw inconsistent("This NSManagedObjectContext has no coordinator and cannot save");
    const guarded = (work: () => HostResult | Promise<HostResult>) =>
      withKeepAlive(host, [self], () => reporting(host, error, work));
    return guarded(async () => {
      if (!(await saving.prepare(context))) return 1;
      if (!parent) return finish(context, saving.store(context));
      // The call may go on after this part of it has returned.
      host.retain(self);
      return queues.on(
        parent,
        () => parents.push(context, parent),
        (push) =>
          guarded(async () => {
            try {
              return await finish(context, push());
            } finally {
              await host.release(self);
            }
          }),
      );
    });
  });
}
