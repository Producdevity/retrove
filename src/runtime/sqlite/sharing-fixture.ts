import { expect } from "vite-plus/test";
import { guest } from "./test-host";

export const Code = {
  Ok: 0,
  Error: 1,
  Busy: 5,
  ReadOnly: 8,
  CannotOpen: 14,
  Misuse: 21,
  Row: 100,
  Done: 101,
} as const;
export const OpenFlag = { ReadOnly: 1, ReadWrite: 2, Create: 4 } as const;
const WORD = 4;
const PAIR = 2;
export const PATH = "/Documents/game.db";
export type Guest = ReturnType<typeof guest>;

export async function opened(files = new Map<string, Uint8Array>(), connections = PAIR) {
  const app = guest(files),
    handles: number[] = [];
  for (let index = 0; index < connections; index++) handles.push(await app.open(PATH));
  const [first = 0, second = 0] = handles;
  return { app, files, first, second };
}
export const number = async (app: Guest, db: number, sql: string) =>
  (await app.scalar(db, sql)).integer;
export const count = (app: Guest, db: number, table = "s") =>
  number(app, db, `SELECT count(*) FROM ${table}`);
/** What another start of the app finds. */
export async function stored(
  files: Map<string, Uint8Array>,
  sql = "SELECT count(*) FROM s",
  path = PATH,
) {
  const app = guest(new Map(files)),
    db = await app.open(path);
  expect((await app.scalar(db, "PRAGMA integrity_check")).text).toBe("ok");
  return number(app, db, sql);
}
export async function openAs(app: Guest, path: string, flags: number) {
  const slot = app.allocate(WORD),
    code = await app.call("_sqlite3_open_v2", app.text(path), slot, flags, 0);
  return { code, db: app.word(slot) };
}
