import type { HostMethod } from "../../objc/host";
import { TableClass } from "./host";
import type { Path } from "./state";
import type { TableSelection } from "./selection";
import type { TableViews } from "./table-views";

/** What the UITableView method groups share: registering methods and refreshing the table. */
export class TableApi {
  constructor(
    readonly tables: TableViews,
    readonly selection: TableSelection,
  ) {}
  get host() {
    return this.tables.host;
  }
  method(selector: string, implementation: HostMethod): void {
    this.host.method(TableClass.Table, false, selector, implementation);
  }
  /** Reloads now, or at the end of the outermost beginUpdates block. */
  async changed(self: number): Promise<void> {
    if (this.tables.get(self).updates > 0) return;
    await this.tables.reload(self);
    await this.tables.tile(self);
  }
  /** An autoreleased NSIndexPath for a row. */
  created(path: Path): number {
    return this.host.autorelease(this.tables.paths.create(path));
  }
}
