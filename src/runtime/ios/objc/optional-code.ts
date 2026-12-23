/** Runs code that is loaded when it is first needed, or `without` when it cannot be loaded. */
export async function withCode<Code, Result>(
  load: () => Promise<Code>,
  run: (code: Code) => Result | Promise<Result>,
  without: (error: unknown) => Result | Promise<Result>,
): Promise<Result> {
  let code: Code;
  try {
    code = await load();
  } catch (error) {
    return without(error);
  }
  return run(code);
}
