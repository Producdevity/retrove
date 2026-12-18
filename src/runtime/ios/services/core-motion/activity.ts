import { Argument } from "../../objc/host";
import { replyLater, type ServiceHost } from "../host";

/** CMErrorMotionActivityNotAvailable: the emulated iPhone 5 has no M7 motion coprocessor. */
const NOT_AVAILABLE = 104;
const DOMAIN = "CMErrorDomain";
const ACTIVITY = "CMMotionActivityManager";
const STEPS = "CMStepCounter";

type ActivityHost = Pick<
  ServiceHost,
  "hostClass" | "method" | "later" | "copyBlock" | "callBlock" | "releaseBlock" | "error"
>;

/** CMMotionActivityManager and CMStepCounter, reporting the hardware as unavailable. */
export function installMotionActivity(host: ActivityHost): void {
  const failure = () => host.error(NOT_AVAILABLE, DOMAIN);
  host.hostClass(ACTIVITY, "NSObject");
  host.method(ACTIVITY, true, "isActivityAvailable", () => 0);
  host.method(
    ACTIVITY,
    false,
    "queryActivityStartingFromDate:toDate:toQueue:withHandler:",
    (_, args) => replyLater(host, args(Argument.Fourth), () => [0, failure()]),
  );
  // The update handler has no error argument; without the hardware it is never called.
  host.method(ACTIVITY, false, "startActivityUpdatesToQueue:withHandler:", () => undefined);
  host.method(ACTIVITY, false, "stopActivityUpdates", () => undefined);
  host.hostClass(STEPS, "NSObject");
  host.method(STEPS, true, "isStepCountingAvailable", () => 0);
  host.method(STEPS, false, "queryStepCountStartingFrom:to:toQueue:withHandler:", (_, args) =>
    replyLater(host, args(Argument.Fourth), () => [0, failure()]),
  );
  host.method(STEPS, false, "startStepCountingUpdatesToQueue:updateOn:withHandler:", (_, args) =>
    replyLater(host, args(Argument.Third), () => [0, 0, failure()]),
  );
  host.method(STEPS, false, "stopStepCountingUpdates", () => undefined);
}
