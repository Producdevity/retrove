import { connectStorageManagement } from "./storage/management";
import type { StorageManagement } from "../../storage/management/service";
import { action, element } from "../../ui/dom";
import { connectAppearance } from "../../ui/appearance";
import { connectCoverageCard } from "./api/coverage-card";
import type { CrashOffers } from "../../diagnostics/crash/offers";
import type { ApiExplorer } from "./api/explorer";
import { connectCpuMethod } from "./cpu-method";
import { connectSchedulingMode } from "./scheduling-mode";
import { connectThreadMode } from "./thread-mode";

function connectPersistence(failure: (error: unknown) => void): () => Promise<void> {
  const persist = element("persist", HTMLButtonElement);
  const value = element("persistence", HTMLSpanElement);
  const status = element("storage-status", HTMLParagraphElement);
  const supported = typeof navigator.storage.persist === "function";
  const refresh = async (): Promise<void> => {
    const kept = supported && (await navigator.storage.persisted());
    value.textContent = supported ? (kept ? "On" : "Off") : "Unavailable";
    persist.hidden = !supported || kept;
  };
  persist.addEventListener(
    "click",
    action(async () => {
      persist.disabled = true;
      try {
        const granted = await navigator.storage.persist();
        await refresh();
        if (!granted)
          status.textContent =
            "The browser denied the request. It may allow the request after you install Retrove.";
      } finally {
        persist.disabled = false;
      }
    }, failure),
  );
  return refresh;
}

export function connectSettings(
  failure: (error: unknown) => void,
  manager: StorageManagement,
  changed: () => Promise<void>,
  explorer: ApiExplorer,
  offers: CrashOffers,
): () => Promise<void> {
  connectAppearance(failure);
  const cpuMethod = connectCpuMethod(failure);
  connectThreadMode(failure);
  connectSchedulingMode(failure);
  const storage = connectStorageManagement(manager, changed, failure);
  const persistence = connectPersistence(failure);
  const crashOffers = element("crash-offers", HTMLInputElement);
  crashOffers.addEventListener("change", () => offers.enable(crashOffers.checked));
  const coverage = connectCoverageCard(explorer, failure);
  return async () => {
    cpuMethod();
    crashOffers.checked = offers.enabled;
    await Promise.all([storage(), persistence(), coverage()]);
  };
}
