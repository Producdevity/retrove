import type { ServiceHost } from "../services/host";
import type { CoreData } from "../coredata/install";
import type { ObjcCore } from "./core";
import type { FoundationFrameworks } from "./foundation-frameworks";

const CORE_DATA = "/CoreData";

/** The frameworks only some apps link, whose code is fetched when one does. */
export class LinkedFrameworks {
  #coreData: CoreData | undefined;
  constructor(
    private readonly core: ObjcCore,
    private readonly service: ServiceHost,
    private readonly frameworks: FoundationFrameworks,
  ) {}
  /** Loads those among the libraries an executable names. */
  async load(libraries: readonly string[]): Promise<void> {
    if (this.#coreData || !libraries.some((name) => name.endsWith(CORE_DATA))) return;
    const { installCoreData } = await import("../coredata/install");
    this.#coreData = installCoreData(this.core, this.service, this.frameworks);
  }
  resolveData(name: string): number | undefined {
    return this.#coreData?.resolveData(name);
  }
}
