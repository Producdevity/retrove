export const UpdateMessage = {
  Apply: "retrove:apply-update",
  Applied: "retrove:update-applied",
  Failed: "retrove:update-failed",
  /** A page has started; `script` is the path of its own script. */
  Started: "retrove:page-started",
} as const;
export const WORKER_PATH = "/sw.js";
export const SHELL_CACHE_PREFIX = "retrove.shell:";
export const BUILD_ID = String(import.meta.env.VITE_RETROVE_REVISION);
