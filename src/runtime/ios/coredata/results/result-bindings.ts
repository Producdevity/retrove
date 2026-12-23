import { Accessors } from "../accessors";
import { CdClass, ROOT_CLASS } from "../constants";
import { reporting } from "../errors";
import { invalid, Table } from "../host";
import type { Requests } from "../fetch/executing";
import { NOT_FOUND } from "../../foundation/index-paths";
import { Argument } from "../../objc/host";
import { Controllers, type ControllerState } from "./controller";
import { SectionInfos } from "./section-info";

const { ResultsController } = CdClass;
const TITLE = "controller:sectionIndexTitleForSectionName:";

/** NSFetchedResultsController. */
export function installResultsControllers(requests: Requests): void {
  const { host } = requests.contexts.objects,
    infos = new SectionInfos(host);
  infos.install();
  host.core.registry.hostClass(ResultsController, ROOT_CLASS);
  const table = new Table<ControllerState>(ResultsController),
    controllers = new Controllers(requests, infos);
  installLifetime(controllers, table);
  installContents(controllers, table);
  installTitles(controllers, table);
}
function installLifetime(controllers: Controllers, table: Table<ControllerState>): void {
  const { contexts } = controllers.requests,
    { host, models } = contexts.objects;
  host.method(
    ResultsController,
    false,
    "initWithFetchRequest:managedObjectContext:sectionNameKeyPath:cacheName:",
    (self, args) => {
      const request = args(Argument.First),
        { sortDescriptors } = models.requests.of(request);
      if (!sortDescriptors || !host.items(sortDescriptors).length)
        throw invalid(
          "An instance of NSFetchedResultsController requires a fetch request with sort descriptors",
        );
      const context = contexts.table.of(args(Argument.Second));
      host.retain(request);
      host.retain(context.pointer);
      table.set(self, {
        ...{ pointer: self, request, context },
        ...{ keyPath: host.textOrNil(args(Argument.Third)) },
        ...{ cacheName: host.textOrNil(args(Argument.Fourth)) },
        ...{ delegate: 0, results: undefined, fetched: 0, sections: 0, listener: undefined },
      });
      return self;
    },
  );
  host.method(ResultsController, false, "dealloc", async (self) => {
    const state = table.find(self);
    table.delete(self);
    if (state) {
      if (state.listener) state.context.listeners.delete(state.listener);
      state.delegate = 0;
      for (const held of [state.fetched, state.sections, state.request, state.context.pointer])
        if (held) await host.release(held);
    }
    host.core.ownership.destroy(self);
  });
  // Results are always fetched anew, so no cache is ever kept.
  host.method(ResultsController, true, "deleteCacheWithName:", () => undefined);
  host.method(ResultsController, false, "performFetch:", (self, args) =>
    reporting(host, args(Argument.First), async () => {
      await controllers.fetch(table.of(self));
      return 1;
    }),
  );
}
function installContents(controllers: Controllers, table: Table<ControllerState>): void {
  const { host } = controllers.requests.contexts.objects;
  const own = new Accessors<ControllerState>(host, ResultsController, (self) => table.of(self));
  own.word("fetchRequest", (state) => state.request);
  own.word("managedObjectContext", (state) => state.context.pointer);
  own.text("sectionNameKeyPath", (state) => state.keyPath);
  own.text("cacheName", (state) => state.cacheName);
  own.word(
    "delegate",
    (state) => state.delegate,
    (state, delegate) => {
      state.delegate = delegate;
    },
  );
  own.word("fetchedObjects", (state) => state.fetched);
  own.word("sections", (state) => state.sections);
  host.method(ResultsController, false, "objectAtIndexPath:", (self, args) =>
    controllers.object(table.of(self), args(Argument.First)),
  );
  host.method(ResultsController, false, "indexPathForObject:", (self, args) =>
    controllers.path(table.of(self).results?.place(args(Argument.First))),
  );
}
function installTitles(controllers: Controllers, table: Table<ControllerState>): void {
  const { infos, requests } = controllers,
    { host } = requests.contexts.objects;
  host.method(ResultsController, false, "sectionIndexTitleForSectionName:", async (self, args) => {
    const { delegate } = table.of(self),
      name = args(Argument.First);
    if (delegate && host.responds(delegate, TITLE))
      return host.object(delegate, TITLE, [self, name]);
    const [initial] = name ? host.text(name) : "";
    return initial === undefined ? 0 : host.string(initial.toUpperCase());
  });
  const titles = (self: number): (string | undefined)[] => {
    const { sections } = table.of(self);
    return sections ? host.items(sections).map((section) => infos.title(section)) : [];
  };
  host.method(ResultsController, false, "sectionIndexTitles", (self) => {
    const distinct = new Set(titles(self).filter((title) => title !== undefined));
    return host.array([...distinct].map((title) => host.string(title)));
  });
  host.method(ResultsController, false, "sectionForSectionIndexTitle:atIndex:", (self, args) => {
    const at = titles(self).indexOf(host.textOrNil(args(Argument.First)));
    return at < 0 ? NOT_FOUND : at;
  });
}
