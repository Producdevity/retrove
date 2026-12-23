import { write32 } from "../../memory/guest-memory";
import { hasBlit } from "../gl-parameters";
import { signed, words2, words4, words5 } from "./arguments";
import { Completion, whenKnown } from "./completion";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { HandleKind } from "./handles";

const SyncEnum = {
  ObjectType: 0x9112,
  Condition: 0x9113,
  Status: 0x9114,
  Flags: 0x9115,
  Fence: 0x9116,
  CommandsComplete: 0x9117,
  Unsignaled: 0x9118,
  Signaled: 0x9119,
} as const;
const WaitResult = {
  AlreadySignaled: 0x911a,
  TimeoutExpired: 0x911b,
  ConditionSatisfied: 0x911c,
  Failed: 0x911d,
} as const;
const FLUSH_COMMANDS_BIT = 1;
const TIMEOUT_IGNORED = 0xffffffff;
const WORD_RANGE = 0x100000000;
const NANOSECONDS_PER_MILLISECOND = 1_000_000;

/** APPLE_sync. All contexts share one command stream, so the server never has to wait. */
export function installSync(host: GlesContext): void {
  const fences = new Map<number, Completion>();
  const fence = (name: number): Completion | undefined => {
    const found = fences.get(name);
    if (!found) host.setError(Gles.InvalidValue);
    return found;
  };
  host.bind("FenceSyncAPPLE", (a) => {
    const gl = host.gl(),
      [condition, flags] = words2(a);
    const error = !hasBlit(gl)
      ? Gles.InvalidOperation
      : condition !== SyncEnum.CommandsComplete
        ? Gles.InvalidEnum
        : flags && Gles.InvalidValue;
    if (error || !hasBlit(gl)) {
      host.setError(error);
      return 0;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return 0;
    const name = host.handles.sync(sync);
    fences.set(
      name,
      new Completion(
        () => gl.isContextLost() || gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.SIGNALED,
      ),
    );
    return name;
  });
  host.bind("IsSyncAPPLE", (a) => Number(host.handles.is(a(0), HandleKind.Sync)));
  host.bind("DeleteSyncAPPLE", (a) => {
    const name = a(0);
    if (!name || !fence(name)) return;
    const gl = host.gl();
    if (hasBlit(gl)) gl.deleteSync(host.handles.getSync(name));
    fences.delete(name);
    host.handles.remove(name, HandleKind.Sync);
  });
  host.bind("ClientWaitSyncAPPLE", (a) => {
    const [name, flags, low, high] = words4(a),
      found = fence(name);
    if (!found) return WaitResult.Failed;
    if (flags & ~FLUSH_COMMANDS_BIT) {
      host.setError(Gles.InvalidValue);
      return WaitResult.Failed;
    }
    if (found.done) return WaitResult.AlreadySignaled;
    if (flags) host.gl().flush();
    const timeout = (high * WORD_RANGE + low) / NANOSECONDS_PER_MILLISECOND;
    const result = (done: boolean): number =>
      done ? WaitResult.ConditionSatisfied : WaitResult.TimeoutExpired;
    if (timeout) return found.within(timeout).then(result);
    const answer = found.check();
    return typeof answer === "boolean" ? result(answer) : answer.then(result);
  });
  host.bind("WaitSyncAPPLE", (a) => {
    const [name, flags, low, high] = words4(a);
    if (!fence(name)) return;
    if (flags || low !== TIMEOUT_IGNORED || high !== TIMEOUT_IGNORED)
      host.setError(Gles.InvalidValue);
  });
  installSyncQuery(host, fence);
}

function installSyncQuery(
  host: GlesContext,
  fence: (name: number) => Completion | undefined,
): void {
  host.bind("GetSyncivAPPLE", (a) => {
    const [name, parameter, capacity, lengthPointer, values] = words5(a),
      found = fence(name);
    if (!found) return undefined;
    if (signed(capacity) < 0) return host.setError(Gles.InvalidValue);
    const answer = (value: number): void => {
      if (capacity) write32(host.cpu, values, value);
      if (lengthPointer) write32(host.cpu, lengthPointer, Math.min(capacity, 1));
    };
    switch (parameter) {
      case SyncEnum.ObjectType:
        return answer(SyncEnum.Fence);
      case SyncEnum.Condition:
        return answer(SyncEnum.CommandsComplete);
      case SyncEnum.Flags:
        return answer(0);
      case SyncEnum.Status:
        return whenKnown(found.check(), (done) =>
          answer(done ? SyncEnum.Signaled : SyncEnum.Unsignaled),
        );
      default:
        return host.setError(Gles.InvalidEnum);
    }
  });
}
