/** Makes something when it is first needed. After a failure the next use tries again. */
export class Once<T> {
  #value: T | undefined;
  #making: Promise<T> | undefined;
  constructor(private readonly make: () => Promise<T>) {}
  peek(): T | undefined {
    return this.#value;
  }
  get(): Promise<T> {
    this.#making ??= this.make().then(
      (value) => (this.#value = value),
      (error: unknown) => {
        this.#making = undefined;
        throw error;
      },
    );
    return this.#making;
  }
}
