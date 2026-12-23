import { CdClass, ROOT_CLASS } from "../constants";
import { address } from "../host";
import { Argument } from "../../objc/host";
import { rootOf } from "../model/structure";
import { sameId, type StoreObjects } from "./coordinator";

const HASH_FACTOR = 31;

/** NSManagedObjectID. */
export function installIds(objects: StoreObjects): void {
  const { host, ids, models } = objects,
    { ObjectId } = CdClass;
  host.core.registry.hostClass(ObjectId, ROOT_CLASS);
  host.method(ObjectId, false, "entity", (self) => models.entity(ids.of(self).entity));
  host.method(ObjectId, false, "isTemporaryID", (self) => Number(ids.of(self).temporary));
  host.method(ObjectId, false, "persistentStore", (self) => {
    const { store } = ids.of(self);
    return store?.pointer ?? 0;
  });
  host.method(ObjectId, false, "URIRepresentation", (self) =>
    host.send(host.classNamed("NSURL"), "URLWithString:", [host.string(objects.uri(ids.of(self)))]),
  );
  host.method(ObjectId, false, "isEqual:", (self, args) => {
    const other = ids.find(args(Argument.First));
    return other && sameId(ids.of(self), other) ? 1 : 0;
  });
  // A permanent id equals the temporary one it replaced, so both have its hash.
  host.method(ObjectId, false, "hash", (self) => {
    const { entity, key, temporary } = ids.of(self).current;
    let hash = temporary ? 0 : key;
    for (const character of rootOf(entity).name)
      hash = Math.imul(hash, HASH_FACTOR) + (character.codePointAt(0) ?? 0);
    return hash;
  });
  host.method(ObjectId, false, "copy", (self) => host.retain(self));
  host.method(ObjectId, false, "description", (self) =>
    host.string(`${address(self)} <${objects.uri(ids.of(self))}>`),
  );
}
