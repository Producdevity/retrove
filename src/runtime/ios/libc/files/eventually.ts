/** A result that is there already or comes later; one that is there keeps the guest running in place. */
export type Eventually<T> = T | Promise<T>;

export function after<T, R>(
  value: Eventually<T>,
  next: (value: T) => Eventually<R>,
): Eventually<R> {
  return value instanceof Promise ? value.then(next) : next(value);
}
/** Runs `work` and turns its failure, now or later, into the result of `failed`. */
export function recover<T>(
  work: () => Eventually<T>,
  failed: (error: unknown) => T,
): Eventually<T> {
  try {
    const value = work();
    return value instanceof Promise ? value.catch(failed) : value;
  } catch (error) {
    return failed(error);
  }
}
