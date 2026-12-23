import type { FoundationHost, HostResult } from "../objc/host";
import type { InstanceValues } from "../objc/instance-values";

/** What the offline service classes need from the runtime. */
export interface ServiceHost extends FoundationHost {
  /** Sends a message; with `optional`, skips receivers that do not respond. */
  send(
    self: number,
    selector: string,
    arguments_?: number[],
    optional?: boolean,
  ): Promise<HostResult>;
  later(task: () => Promise<void>): void;
  /** Runs a task after a time, unless the function it returns is called. */
  delay(milliseconds: number, task: () => Promise<void>): () => void;
  /** A class pointer by name, or 0 when the runtime has no such class. */
  classNamed(name: string): number;
  /**
   * Runs `task` each time the app has entered the background, after the app itself. The page may be
   * frozen or gone right after it, so it must not leave work for a later turn.
   */
  onBackground(task: () => Promise<void>): void;
  /** Runs `task` each time the app has returned from the background. */
  onForeground(task: () => void): void;
  /** Posts to the default NSNotificationCenter. */
  post(notification: string, object: number): Promise<void>;
  /** An autoreleased NSError. */
  error(code: number, domain: string): number;
  /** An autoreleased NSArray holding `values`. */
  array(values: readonly number[]): number;
  /** Calls a guest block with its arguments after the block pointer. */
  callBlock(block: number, args: number[]): Promise<unknown>;
  copyBlock(block: number): Promise<number>;
  releaseBlock(block: number): Promise<void>;
  /** Runs the named class's dealloc, for a subclass that has cleaned up its own state. */
  deallocAs(className: string, self: number): Promise<void>;
}

/** Calls a completion block on the next run loop turn. */
export async function replyLater(
  host: Pick<ServiceHost, "later" | "copyBlock" | "callBlock" | "releaseBlock">,
  block: number,
  args: () => number[],
): Promise<void> {
  if (!block) return;
  const copy = await host.copyBlock(block);
  host.later(async () => {
    try {
      await host.callBlock(copy, args());
    } finally {
      await host.releaseBlock(copy);
    }
  });
}

/**
 * A system screen that cannot work here: once shown, it tells its delegate that it ended, or
 * closes itself when nobody listens.
 */
export function endWhenShown(
  host: ServiceHost,
  className: string,
  delegate: (self: number) => number,
  selector: string,
  trailing: () => number[] = () => [],
): void {
  host.method(className, false, "viewDidAppear:", (self) => {
    host.retain(self);
    host.later(async () => {
      try {
        const target = delegate(self);
        if (target) await host.send(target, selector, [self, ...trailing()], true);
        else await host.send(self, "dismissModalViewControllerAnimated:", [1]);
      } finally {
        await host.release(self);
      }
    });
  });
}

/**
 * Tells a weak delegate about a failure on the next run loop turn, if it still listens. The object
 * `kept` stays alive until then.
 */
export function failLater(
  host: ServiceHost,
  delegate: () => number,
  selector: string,
  leading: number[],
  error: () => number,
  kept = 0,
): void {
  if (kept) host.retain(kept);
  host.later(async () => {
    try {
      const target = delegate();
      if (target) await host.send(target, selector, [...leading, error()], true);
    } finally {
      if (kept) await host.release(kept);
    }
  });
}

/** Installs a getter and setter pair for a weak delegate stored per instance. */
export function delegateAccessors(
  host: ServiceHost,
  className: string,
  delegates: Map<number, number>,
  name = "delegate",
): void {
  const setter = `set${name[0]?.toUpperCase() ?? ""}${name.slice(1)}:`;
  host.method(className, false, name, (self) => delegates.get(self) ?? 0);
  host.method(className, false, setter, (self, args) => {
    if (args(0)) delegates.set(self, args(0));
    else delegates.delete(self);
  });
}

/** Stores a copy of an object for a `copy` property, so later changes to the original do not reach it. */
export async function holdCopy(
  host: ServiceHost,
  values: InstanceValues,
  self: number,
  name: string,
  value: number,
): Promise<void> {
  if (!value) return values.hold(self, name, 0);
  const copy = Number(await host.send(value, "copy"));
  await values.hold(self, name, copy);
  await host.release(copy);
}
