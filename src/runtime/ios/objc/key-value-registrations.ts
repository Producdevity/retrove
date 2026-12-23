import type { Mutation } from "./key-value-mutations";

/** NSKeyValueObservingOptions. */
export const ObservingOption = { New: 1, Old: 2, Initial: 4, Prior: 8 } as const;
export interface Link {
  readonly object: number;
  readonly key: string;
}
export interface Pending {
  readonly link: number;
  /** The thread that changes the value. */
  readonly thread: number;
  readonly old: number;
  readonly added: number;
  readonly mutation?: Mutation | undefined;
}
export interface Registration {
  readonly target: number;
  readonly observer: number;
  readonly keyPath: string;
  readonly options: number;
  readonly context: number;
  readonly path: readonly string[];
  readonly chain: Link[];
  readonly pending: Pending[];
  /** Counts how often its links were made again; one that waits meanwhile leaves them to the next. */
  relinks: number;
  /** Set once the observer hears no more, which can happen while another thread notifies it. */
  removed: boolean;
}
export interface Change {
  readonly prior?: boolean | undefined;
  readonly newValue?: number | undefined;
  readonly oldValue?: number | undefined;
  readonly kind?: number | undefined;
  readonly indexes?: number | undefined;
}
export interface RegistrationIndex {
  readonly create: (
    target: number,
    observer: number,
    keyPath: string,
    options: number,
    context: number,
  ) => Registration;
  readonly add: (registration: Registration) => void;
  /** Removes the newest registration that matches; undefined context matches any. */
  readonly take: (
    target: number,
    observer: number,
    keyPath: string,
    context: number | undefined,
  ) => Registration | undefined;
  readonly forObject: (object: number) => Registration[];
  readonly drop: (target: number) => Registration[];
  readonly index: (registration: Registration) => void;
  readonly unindex: (registration: Registration) => void;
}
/** Which registrations a target owns and which objects each registration's key path passes through. */
export function registrationIndex(): RegistrationIndex {
  const byTarget = new Map<number, Registration[]>();
  const byObject = new Map<number, Set<Registration>>();
  const unindex = (registration: Registration): void => {
    for (const { object } of registration.chain) byObject.get(object)?.delete(registration);
  };
  const end = (registration: Registration): void => {
    registration.removed = true;
    unindex(registration);
  };
  return {
    create: (target, observer, keyPath, options, context) => ({
      target,
      observer,
      keyPath,
      options,
      context,
      path: keyPath.split("."),
      chain: [],
      pending: [],
      relinks: 0,
      removed: false,
    }),
    add: (registration) =>
      void byTarget.set(registration.target, [
        ...(byTarget.get(registration.target) ?? []),
        registration,
      ]),
    take: (target, observer, keyPath, context) => {
      const list = byTarget.get(target) ?? [];
      const at = list.findLastIndex(
        (entry) =>
          entry.observer === observer &&
          entry.keyPath === keyPath &&
          (context === undefined || entry.context === context),
      );
      const [registration] = at < 0 ? [] : list.splice(at, 1);
      if (registration) end(registration);
      return registration;
    },
    forObject: (object) => [...(byObject.get(object) ?? [])],
    drop: (target) => {
      const dropped = byTarget.get(target) ?? [];
      byTarget.delete(target);
      for (const registration of dropped) end(registration);
      byObject.delete(target);
      return dropped;
    },
    index: (registration) => {
      for (const { object } of registration.chain) {
        const set = byObject.get(object) ?? new Set<Registration>();
        set.add(registration);
        byObject.set(object, set);
      }
    },
    unindex,
  };
}
