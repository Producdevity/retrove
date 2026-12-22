import type { HostResult, HostWait } from "../../objc/host";
import { pointerResult } from "../../objc/runtime-types";
import { ErrorDomain } from "../host/constants";
import {
  AccessQueue,
  asksFor,
  contains,
  PresenterAsk,
  type Access,
  type AccessItem,
} from "./coordinated-access";
import type { FilePresenters } from "./file-presenters";

const USER_CANCELLED = 3072;
const RELINQUISH: readonly string[] = [
  PresenterAsk.RelinquishToReader,
  PresenterAsk.RelinquishToWriter,
];
const DID_CHANGE = "presentedItemDidChange";
const DID_MOVE = "presentedItemDidMoveToURL:";
const SUBITEM_MOVED = "presentedSubitemAtURL:didMoveToURL:";
const SUBITEM_CHANGED = "presentedSubitemDidChangeAtURL:";
const SUBITEM_APPEARED = "presentedSubitemDidAppearAtURL:";

export interface Coordinator {
  presenter: number;
  purpose: string;
  /** Whether the app may still choose the purpose identifier. */
  unnamed: boolean;
  cancelled: boolean;
  /** Blocks that were called, and that go away with the coordinator. */
  readonly blocks: number[];
}
export interface Request {
  readonly items: () => Promise<AccessItem[]>;
  readonly error: number;
  /** Calls the app's block; the access ends when this returns, unless it is a batch. */
  readonly run: (access: Access) => Promise<void>;
  readonly batched?: boolean;
}
/** Parks the thread and then calls the method again, with r0 restored to the receiver. */
interface Repeat extends HostWait {
  readonly again: true;
}

export class FileCoordination {
  readonly #accesses = new AccessQueue();
  readonly #parked = new Set<Access>();
  constructor(readonly presenters: FilePresenters) {}

  /** One pass over an access; a thread that has to wait comes back here for the next. */
  async coordinate(self: number, state: Coordinator, request: Request): Promise<HostResult> {
    const { host } = this.presenters.files,
      thread = host.threadId();
    const access = this.#resumed(self, thread) ?? (await this.#begin(self, state, thread, request));
    this.#parked.delete(access);
    access.resumed = false;
    const park = (ready: () => boolean): Repeat => {
      this.#parked.add(access);
      const wait = (): number | undefined => {
        access.resumed = state.cancelled || ready();
        return access.resumed ? self : undefined;
      };
      return { again: true, wait };
    };
    if (!state.cancelled) {
      if (!request.batched && !access.asking && this.#accesses.blocked(access))
        return park(() => !this.#accesses.blocked(access));
      if (!access.asking) await this.#ask(state, access, Boolean(request.batched));
      if (access.asked.size && !access.failure)
        return park(() => !access.asked.size || access.failure !== 0);
    }
    const failure = state.cancelled
      ? this.presenters.files.makeError(USER_CANCELLED, ErrorDomain.Cocoa)
      : access.failure;
    if (failure) {
      if (request.error) host.write(request.error, host.autorelease(host.retain(failure)));
      return this.finish(access);
    }
    access.running = true;
    if (request.batched) return request.run(access);
    const existed = await this.#existing(access);
    try {
      await request.run(access);
    } finally {
      await this.finish(access);
    }
    await this.#changed(state, access, existed);
  }
  /** Other work may run on a parked thread, so its own access is the one that stopped waiting. */
  #resumed(self: number, thread: number): Access | undefined {
    return [...this.#parked].find(
      (access) => access.resumed && access.coordinator === self && access.thread === thread,
    );
  }
  async #begin(
    self: number,
    { presenter, purpose }: Coordinator,
    thread: number,
    request: Request,
  ): Promise<Access> {
    const items = await request.items();
    this.presenters.files.host.retain(self);
    for (const { url } of items) this.presenters.files.host.retain(url);
    const access: Access = {
      coordinator: self,
      thread,
      purpose,
      items,
      presenter,
      asked: new Set(),
      reacquire: [],
      asking: false,
      running: false,
      resumed: false,
      failure: 0,
    };
    if (!request.batched) this.#accesses.add(access);
    return access;
  }
  async finish(access: Access): Promise<void> {
    const { host } = this.presenters.files;
    this.#accesses.end(access);
    access.asked.clear();
    for (const { presenter, block } of access.reacquire.splice(0))
      await this.presenters.post(presenter, () => this.#callAndRelease(block));
    for (const { url } of access.items) await host.release(url);
    if (access.failure) await host.release(access.failure);
    await host.release(access.coordinator);
  }
  async #callAndRelease(block: number): Promise<void> {
    const { host } = this.presenters.files;
    await host.callBlock(block, []);
    await host.blocks().release(block);
  }
  async #ask(state: Coordinator, access: Access, batched: boolean): Promise<void> {
    access.asking = true;
    const waiting: [number, PresenterAsk[]][] = [];
    for (const { presenter, path } of await this.presenters.others(state.presenter)) {
      const asks = new Set(access.items.flatMap((item) => asksFor(item, path, batched)));
      const known = [...asks].filter((ask) => this.presenters.responds(presenter, ask));
      if (known.length) waiting.push([presenter, known]);
    }
    for (const [presenter] of waiting) access.asked.add(presenter);
    for (const [presenter, asks] of waiting) await this.#send(state, access, presenter, asks);
  }
  /** Sends the first message; its answer sends the next one, and the last answer frees the access. */
  async #send(
    state: Coordinator,
    access: Access,
    presenter: number,
    [ask, ...rest]: readonly PresenterAsk[],
  ): Promise<void> {
    if (ask === undefined) {
      access.asked.delete(presenter);
      return;
    }
    const { files, blocks } = this.presenters,
      { host } = files;
    let answered = false;
    const block = blocks.create(async (args) => {
      if (answered) return;
      answered = true;
      state.blocks.push(block);
      const answer = args(1),
        waiting = access.asked.has(presenter);
      if (RELINQUISH.includes(ask)) {
        const reacquirer = answer && (await host.blocks().copy(answer));
        if (reacquirer && waiting) access.reacquire.push({ presenter, block: reacquirer });
        else if (reacquirer)
          await this.presenters.post(presenter, () => this.#callAndRelease(reacquirer));
      } else if (answer && waiting && !access.failure) access.failure = host.retain(answer);
      if (waiting) await this.#send(state, access, presenter, rest);
    });
    host.retain(access.coordinator);
    await this.presenters.post(presenter, async () => {
      await host.send(presenter, ask, [block]);
      await host.release(access.coordinator);
    });
  }
  async #exists(path: string): Promise<boolean> {
    const { files } = this.presenters;
    return Boolean(await files.pathCall(path, (pointer) => files.stat(pointer, 0)));
  }
  async #existing(access: Access): Promise<ReadonlySet<string>> {
    const result = new Set<string>();
    for (const { path, write } of access.items)
      if (write && (await this.#exists(path))) result.add(path);
    return result;
  }
  /** Tells presenters of written items, and of directories around them, about the change. */
  async #changed(state: Coordinator, access: Access, existed: ReadonlySet<string>): Promise<void> {
    const { presenters } = this;
    for (const item of access.items) {
      if (!item.write || !(await this.#exists(item.path))) continue;
      for (const { presenter, path } of await presenters.others(state.presenter))
        if (path === item.path) await presenters.notify(presenter, DID_CHANGE);
        else if (contains(path, item.path))
          await presenters.notify(
            presenter,
            existed.has(item.path) ? SUBITEM_CHANGED : SUBITEM_APPEARED,
            [await this.url(item.path)],
          );
    }
  }
  async url(path: string): Promise<number> {
    const { files } = this.presenters;
    return pointerResult(
      await files.host.send(files.className("NSURL"), "fileURLWithPath:", [
        files.host.string(path),
      ]),
    );
  }
  /** Tells presenters and waiting accesses that an item has a new place. */
  async moved(state: Coordinator, from: number, to: number): Promise<void> {
    const { presenters } = this,
      { host } = presenters.files;
    const [old, now] = [await presenters.path(from), await presenters.path(to)];
    if (old === undefined || now === undefined || old === now) return;
    for (const item of this.#accesses.waiting())
      if (item.path === old || contains(old, item.path)) {
        const previous = item.url;
        item.path = now + item.path.slice(old.length);
        item.url = host.retain(await this.url(item.path));
        await host.release(previous);
      }
    for (const { presenter, path } of await presenters.others(state.presenter))
      if (path === old || contains(old, path))
        await presenters.notify(presenter, DID_MOVE, [
          path === old ? to : await this.url(now + path.slice(old.length)),
        ]);
      else if (contains(path, old)) await presenters.notify(presenter, SUBITEM_MOVED, [from, to]);
  }
}
