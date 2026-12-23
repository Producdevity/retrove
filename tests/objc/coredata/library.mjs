import {codeModel, coreData, FOLDER, Rule, Type} from './fixture.mjs';

export const PATH = `${FOLDER}/Library.sqlite`;
export const LIBRARY = {
  Item: {class: 'Item', abstract: true, attributes: {title: {type: Type.String, required: true}, added: Type.Date}, relationships: {tags: {to: 'Tag', inverse: 'items', many: true}}},
  Book: {class: 'Book', parent: 'Item', attributes: {pages: {type: Type.Integer32, default: x => x.numberOf(1)}, price: Type.Decimal, lent: Type.Boolean, rating: Type.Double, cover: Type.Binary, notes: Type.Transformable, draft: {type: Type.String, transient: true}}, relationships: {author: {to: 'Author', inverse: 'books'}, chapters: {to: 'Chapter', inverse: 'book', many: true, ordered: true, rule: Rule.Cascade}}},
  Author: {class: 'Author', attributes: {name: Type.String}, relationships: {books: {to: 'Book', inverse: 'author', many: true}, friends: {to: 'Author', inverse: 'friends', many: true}}},
  Chapter: {attributes: {title: Type.String}, relationships: {book: {to: 'Book', inverse: 'chapters'}}},
  Tag: {attributes: {name: Type.String}, relationships: {items: {to: 'Item', inverse: 'tags', many: true}}},
};
export const CLASSES = {
  Item: ['NSManagedObject', {}],
  Book: ['Item', {}, {pages: 'Ti,D,N', lent: 'Tc,D,N,GisLent', rating: 'Td,D,N', added: 'Td,D,N', title: 'T@"NSString",&,D,N', author: 'T@"Author",&,D,N'}],
  Author: ['NSManagedObject', {}],
};
/** An app with a library model, a coordinator and a store. */
export async function library(t, {spec = LIBRARY, classes = CLASSES, path = PATH, type = 'NSSQLiteStoreType', model = x => codeModel(x, spec), ...options} = {}) {
  const x = await coreData(t, {classes, ...options}), {send, make} = x;
  const symbol = name => x.read(x.objc.resolveData(`_${name}`));
  const lib = {...x, symbol};
  lib.model = await model(x);
  lib.coordinate = async (storeOptions = 0, at = path) => {
    const owner = await make('NSPersistentStoreCoordinator', 'initWithManagedObjectModel:', lib.model);
    const [store, error] = await x.failing(async slot => send(owner, 'addPersistentStoreWithType:configuration:URL:options:error:', symbol(type), 0, await x.url(at), storeOptions, slot));
    if (error) throw Error(`Store: ${await x.code32(error)} ${await x.text(await send(error, 'description'))}`);
    return {owner, store};
  };
  lib.context = async (owner = lib.owner, concurrency = 0) => {
    const context = await make('NSManagedObjectContext', 'initWithConcurrencyType:', concurrency);
    if (owner) await send(context, 'setPersistentStoreCoordinator:', owner);
    return context;
  };
  lib.add = async (context, entity, values = {}) => {
    const object = await send(x.cls('NSEntityDescription'), 'insertNewObjectForEntityForName:inManagedObjectContext:', await x.str(entity), context);
    for (const [key, value] of Object.entries(values)) await x.set(object, key, typeof value === 'string' ? await x.str(value) : value);
    return object;
  };
  lib.save = async context => {
    const [saved, error] = await x.failing(slot => send(context, 'save:', slot));
    if (!saved) throw Error(`Save: ${await x.code32(error)} ${await x.text(await send(error, 'description'))}`);
  };
  lib.uri = async object => x.text(await send(await send(await send(object, 'objectID'), 'URIRepresentation'), 'absoluteString'));
  /** The same record in another context. */
  lib.same = async (context, object) => send(context, 'objectWithID:', await send(object, 'objectID'));
  Object.assign(lib, await lib.coordinate());
  return lib;
}
