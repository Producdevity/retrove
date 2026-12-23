import { ROOT_CLASS } from "../constants";
import { Table, type CdHost } from "../host";
import type { ControllerState } from "./controller";
import type { Results } from "./sections";

const INFO = "_NSDefaultSectionInfo";
interface Info {
  readonly name: string | undefined;
  readonly title: string | undefined;
  /** A retained array. */
  readonly objects: number;
}
/** The guest objects that describe the sections of a controller. */
export class SectionInfos {
  readonly #infos = new Table<Info>(INFO);
  constructor(private readonly host: CdHost) {}
  install(): void {
    const { host } = this,
      infos = this.#infos;
    host.core.registry.hostClass(INFO, ROOT_CLASS);
    host.method(INFO, false, "name", (self) => host.stringOrNil(infos.of(self).name));
    host.method(INFO, false, "indexTitle", (self) => host.stringOrNil(infos.of(self).title));
    host.method(INFO, false, "objects", (self) => infos.of(self).objects);
    host.method(
      INFO,
      false,
      "numberOfObjects",
      (self) => host.items(infos.of(self).objects).length,
    );
    host.method(INFO, false, "dealloc", async (self) => {
      const info = infos.find(self);
      infos.delete(self);
      if (info) await host.release(info.objects);
      host.core.ownership.destroy(self);
    });
  }
  title(section: number): string | undefined {
    return this.#infos.of(section).title;
  }
  /** Asks the controller, or its delegate, for the letter that stands for a section. */
  async #title(state: ControllerState, name: string | undefined): Promise<string | undefined> {
    if (name === undefined) return undefined;
    const { host } = this;
    const title = await host.object(state.pointer, "sectionIndexTitleForSectionName:", [
      host.string(name),
    ]);
    return host.textOrNil(title);
  }
  async make(state: ControllerState, { sections }: Results): Promise<number> {
    const { host } = this,
      made: number[] = [];
    for (const { name, objects } of sections) {
      const info = host.make(INFO);
      const title = await this.#title(state, name);
      this.#infos.set(info, { name, title, objects: host.retain(host.array(objects)) });
      made.push(info);
    }
    return host.array(made);
  }
}
