import { GuestRaise, ExceptionName } from "../../foundation/exceptions";
import type { RelationshipState } from "../model/state";
import type { Properties } from "./properties";
import type { ObjectState } from "./state";

const NOT_FOUND = 0x7fffffff;

/** Edits of an ordered relationship by position. */
export interface IndexedEdits {
  /** The positions in an NSIndexSet. */
  readonly read: (indexSet: number) => Promise<number[]>;
  readonly insert: (
    state: ObjectState,
    relationship: RelationshipState,
    members: readonly number[],
    at: readonly number[],
  ) => Promise<void>;
  readonly removeAt: (
    state: ObjectState,
    relationship: RelationshipState,
    at: readonly number[],
  ) => Promise<void>;
  readonly replaceAt: (
    state: ObjectState,
    relationship: RelationshipState,
    at: readonly number[],
    members: readonly number[],
  ) => Promise<void>;
}
export function indexesOf({ objects, relationships }: Properties): IndexedEdits {
  const { host } = objects;
  const list = async (state: ObjectState, { name }: RelationshipState) =>
    host.items(await objects.value(state, name));
  const inside = (length: number, at: readonly number[]): void => {
    for (const index of at)
      if (index >= length)
        throw new GuestRaise(
          ExceptionName.Range,
          `index ${index} beyond bounds [0 .. ${length - 1}]`,
        );
  };
  const insert: IndexedEdits["insert"] = async (state, relationship, members, at) => {
    for (const [position, member] of members.entries()) {
      const index = at[position] ?? 0;
      inside((await list(state, relationship)).length + 1, [index]);
      await relationships.add(state, relationship, [member], index);
    }
  };
  return {
    read: async (indexSet) => {
      const found: number[] = [];
      let index = Number(await host.send(indexSet, "firstIndex"));
      while (index !== NOT_FOUND) {
        found.push(index);
        index = Number(await host.send(indexSet, "indexGreaterThanIndex:", [index]));
      }
      return found;
    },
    insert,
    removeAt: async (state, relationship, at) => {
      const members = await list(state, relationship);
      inside(members.length, at);
      await relationships.remove(
        state,
        relationship,
        at.flatMap((index) => members[index] ?? []),
      );
    },
    replaceAt: async (state, relationship, at, members) => {
      const present = await list(state, relationship);
      inside(present.length, at);
      const wanted = [...present];
      for (const [position, index] of at.entries())
        wanted[index] = members[position] ?? wanted[index] ?? 0;
      await relationships.replace(state, relationship, wanted);
    },
  };
}
