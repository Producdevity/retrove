import { Argument } from "../../objc/host";
import { AddressBookError, RecordType } from "./constants";
import type { AddressBookFunctions, AddressBookHost } from "./host";
import type { AddressRecords } from "./records";

/** The members of the groups that are created in memory. */
export class GroupMembers {
  readonly #members = new Map<number, number[]>();
  constructor(private readonly host: AddressBookHost) {}
  of(group: number): number[] {
    const members = this.#members.get(group) ?? [];
    this.#members.set(group, members);
    return members;
  }
  async forget(group: number): Promise<void> {
    const members = this.#members.get(group) ?? [];
    this.#members.delete(group);
    for (const member of members) await this.host.release(member);
  }
}

/** ABGroups that no address book has. */
export function groupFunctions(
  host: AddressBookHost,
  records: AddressRecords,
  members: GroupMembers,
  sorted: (people: readonly number[], ordering: number) => Promise<number[]>,
): AddressBookFunctions {
  const { First, Second, Third } = Argument;
  const isGroup = (pointer: number): boolean => records.typeOf(pointer) === RecordType.Group;
  const create = () => records.create(RecordType.Group);
  return {
    _ABGroupCreate: create,
    _ABGroupCreateInSource: create,
    _ABGroupCopySource: () => 0,
    _ABGroupAddMember: (a) => {
      const [group, person] = [a(First), a(Second)];
      if (!isGroup(group) || records.typeOf(person) !== RecordType.Person)
        return records.fail(a(Third), AddressBookError.NotPermittedByStore);
      const list = members.of(group);
      if (list.includes(person)) return 0;
      list.push(host.retain(person));
      return 1;
    },
    _ABGroupRemoveMember: async (a) => {
      const [group, person] = [a(First), a(Second)];
      const list = isGroup(group) ? members.of(group) : [],
        index = list.indexOf(person);
      if (index < 0) return records.fail(a(Third), AddressBookError.NotPermittedByStore);
      list.splice(index, 1);
      await host.release(person);
      return 1;
    },
    _ABGroupCopyArrayOfAllMembers: (a) =>
      isGroup(a(First)) ? host.array(members.of(a(First))) : 0,
    _ABGroupCopyArrayOfAllMembersWithSortOrdering: async (a) =>
      isGroup(a(First)) ? host.array(await sorted(members.of(a(First)), a(Second))) : 0,
  };
}
