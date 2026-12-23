import type { FrameworkExports, FrameworkHost } from "../../frameworks/framework";
import { emptyGetters } from "../../frameworks/helpers";

const ACTIVITY = "CMMotionActivity";

/**
 * Activities that the motion coprocessor recognizes. There is none here, so nothing hands one out
 * and an app's own has nothing in it.
 */
export function install({ service }: FrameworkHost): FrameworkExports {
  service.hostClass(ACTIVITY, "CMLogItem");
  emptyGetters(
    service,
    ACTIVITY,
    "automotive confidence running startDate stationary unknown walking",
  );
  return {};
}
