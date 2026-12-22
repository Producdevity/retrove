import { Argument, type GuestArguments, type HostMethod } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import type { Access, AccessItem } from "./coordinated-access";
import { FileCoordination, type Coordinator } from "./file-coordination";
import { FilePresenters } from "./file-presenters";
import type { HostFiles } from "./host-files";

const CLASS = "NSFileCoordinator";
const HEX = 16;
/** Arguments of the coordinating methods with two items, and of the batch method. */
const Pair = { Url: 0, Options: 1, OtherUrl: 2, OtherOptions: 3, Error: 4, Block: 5 } as const;

/** The coordinators the app made, and the purpose each works for. */
class Coordinators {
  readonly #states = new Map<number, Coordinator>();
  readonly #process = crypto.randomUUID();
  constructor(private readonly presenters: FilePresenters) {}
  /** Coordinators made for the same presenter share a purpose, and so never wait for each other. */
  start(self: number, presenter: number): number {
    if (presenter) this.presenters.files.host.retain(presenter);
    this.#states.set(self, {
      presenter,
      purpose: presenter ? `${this.#process}-${presenter.toString(HEX)}` : crypto.randomUUID(),
      unnamed: !presenter,
      cancelled: false,
      blocks: [],
    });
    return self;
  }
  get(self: number): Coordinator {
    const state = this.#states.get(self);
    if (!state) throw new Error("The NSFileCoordinator was not initialized");
    return state;
  }
  async dispose(self: number): Promise<void> {
    const state = this.#states.get(self);
    this.#states.delete(self);
    for (const block of state?.blocks ?? []) this.presenters.blocks.free(block);
    if (state?.presenter) await this.presenters.files.host.release(state.presenter);
  }
}

function installAccesses(coordination: FileCoordination, coordinators: Coordinators): void {
  const { presenters } = coordination,
    { host } = presenters.files;
  const item = async (url: number, options: number, write: boolean): Promise<AccessItem> => {
    const path = await presenters.path(url);
    if (path === undefined)
      throw new GuestRaise(ExceptionName.InvalidArgument, "File coordination needs a file URL.");
    return { path, url, options, write };
  };
  const single = (selector: string, write: boolean) =>
    host.method(CLASS, false, selector, (self, args) =>
      coordination.coordinate(self, coordinators.get(self), {
        items: async () => [await item(args(Argument.First), args(Argument.Second), write)],
        error: args(Argument.Third),
        run: (access) => call(args(Argument.Fourth), access),
      }),
    );
  const pair = (selector: string, firstWrites: boolean) =>
    host.method(CLASS, false, selector, (self, args) =>
      coordination.coordinate(self, coordinators.get(self), {
        items: async () => [
          await item(args(Pair.Url), args(Pair.Options), firstWrites),
          await item(args(Pair.OtherUrl), args(Pair.OtherOptions), true),
        ],
        error: args(Pair.Error),
        run: (access) => call(args(Pair.Block), access),
      }),
    );
  const call = async (block: number, { items }: Access): Promise<void> => {
    await host.callBlock(
      block,
      items.map(({ url }) => url),
    );
  };
  single("coordinateReadingItemAtURL:options:error:byAccessor:", false);
  single("coordinateWritingItemAtURL:options:error:byAccessor:", true);
  pair("coordinateReadingItemAtURL:options:writingItemAtURL:options:error:byAccessor:", false);
  pair("coordinateWritingItemAtURL:options:writingItemAtURL:options:error:byAccessor:", true);
  const all = async (urls: number, options: number, write: boolean): Promise<AccessItem[]> => {
    const items: AccessItem[] = [];
    for (const url of urls ? host.items(urls) : []) items.push(await item(url, options, write));
    return items;
  };
  const batch = async (state: Coordinator, args: GuestArguments, access: Access) => {
    let done = false;
    const completion = presenters.blocks.create(async () => {
      if (done) return;
      done = true;
      state.blocks.push(completion);
      await coordination.finish(access);
    });
    await host.callBlock(args(Pair.Block), [completion]);
  };
  host.method(
    CLASS,
    false,
    "prepareForReadingItemsAtURLs:options:writingItemsAtURLs:options:error:byAccessor:",
    (self, args) => {
      const state = coordinators.get(self);
      return coordination.coordinate(self, state, {
        items: async () => [
          ...(await all(args(Pair.Url), args(Pair.Options), false)),
          ...(await all(args(Pair.OtherUrl), args(Pair.OtherOptions), true)),
        ],
        error: args(Pair.Error),
        run: (access) => batch(state, args, access),
        batched: true,
      });
    },
  );
}

/** NSFileCoordinator over the presenters of this process; no other process shares its files. */
export function installFileCoordinators(files: HostFiles): void {
  const { host } = files;
  host.hostClass(CLASS, "NSObject");
  const presenters = new FilePresenters(files),
    coordination = new FileCoordination(presenters),
    coordinators = new Coordinators(presenters);
  const method = (selector: string, body: HostMethod) => host.method(CLASS, false, selector, body);
  host.method(CLASS, true, "addFilePresenter:", (_, args) => presenters.add(args(Argument.First)));
  host.method(CLASS, true, "removeFilePresenter:", (_, args) =>
    presenters.remove(args(Argument.First)),
  );
  host.method(CLASS, true, "filePresenters", () =>
    host.autorelease(host.array([...presenters.all])),
  );
  method("init", (self) => coordinators.start(self, 0));
  method("initWithFilePresenter:", (self, args) => coordinators.start(self, args(Argument.First)));
  method("purposeIdentifier", (self) => host.string(coordinators.get(self).purpose));
  method("setPurposeIdentifier:", (self, args) => {
    const state = coordinators.get(self),
      purpose = args(Argument.First) ? host.text(args(Argument.First)) : "";
    if (!purpose || !state.unnamed)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "A purpose identifier can be set once, and not to nil or an empty string.",
      );
    state.purpose = purpose;
    state.unnamed = false;
  });
  method("cancel", (self) => {
    coordinators.get(self).cancelled = true;
  });
  // The announcement only matters to a sandboxed Mac app; on iOS it does nothing.
  method("itemAtURL:willMoveToURL:", () => undefined);
  method("itemAtURL:didMoveToURL:", (self, args) =>
    coordination.moved(coordinators.get(self), args(Argument.First), args(Argument.Second)),
  );
  method("dealloc", async (self) => {
    await coordinators.dispose(self);
    host.destroy(self);
  });
  installAccesses(coordination, coordinators);
}
