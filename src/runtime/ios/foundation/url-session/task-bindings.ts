import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import { SessionClass } from "./constants";
import { requireDispatch } from "./host-block";
import type { Sessions } from "./session";
import { swapHeld } from "../../objc/swap-held";

const TASK = SessionClass.Task;
const COUNTERS = [
  ["countOfBytesReceived", "received"],
  ["countOfBytesSent", "sent"],
  ["countOfBytesExpectedToReceive", "expectedReceive"],
  ["countOfBytesExpectedToSend", "expectedSend"],
] as const;
const OBJECT_PROPERTIES = [
  ["originalRequest", "original"],
  ["currentRequest", "current"],
  ["response", "response"],
  ["error", "error"],
  ["taskDescription", "description"],
] as const;

export function installTasks(ctx: FoundationContext, sessions: Sessions): void {
  const { method, hostClass } = ctx;
  hostClass(TASK, "NSObject");
  hostClass(SessionClass.Data, TASK);
  hostClass(SessionClass.Upload, SessionClass.Data);
  hostClass(SessionClass.Download, TASK);
  method(TASK, false, "taskIdentifier", (self) => sessions.task(self).id);
  method(TASK, false, "state", (self) => sessions.task(self).state);
  for (const [getter, field] of COUNTERS)
    method(TASK, false, getter, (self) => sessions.task(self)[field]);
  for (const [getter, field] of OBJECT_PROPERTIES)
    method(TASK, false, getter, (self) => sessions.task(self)[field]);
  method(TASK, false, "setTaskDescription:", async (self, args) => {
    const task = sessions.task(self);
    const value = args(Argument.First);
    const copied = value ? await ctx.send(value, "copy") : 0;
    await swapHeld(task, "description", typeof copied === "number" ? copied : 0, ctx.release);
  });
  method(TASK, false, "resume", (self) => sessions.resume(sessions.task(self)));
  method(TASK, false, "suspend", (self) => sessions.suspend(sessions.task(self)));
  method(TASK, false, "cancel", (self) => sessions.flow.cancel(sessions.task(self)));
  method(SessionClass.Download, false, "cancelByProducingResumeData:", async (self, args) => {
    const task = sessions.task(self);
    sessions.flow.cancel(task);
    if (args(Argument.First)) await sessions.later(args(Argument.First), () => [0]);
  });
  method(TASK, false, "dealloc", async (self) => {
    const task = sessions.tasks.get(self);
    sessions.tasks.delete(self);
    if (task) {
      const pointers = [task.original, task.current, task.body, task.description, ...task.owned];
      for (const pointer of pointers) if (pointer) await ctx.release(pointer);
      if (task.handler) await requireDispatch(ctx).release(task.handler);
    }
    ctx.destroy(self);
  });
}
