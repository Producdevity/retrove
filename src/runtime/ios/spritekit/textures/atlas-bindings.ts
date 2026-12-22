import { SkClass } from "../constants";
import type { SkHost } from "../host";
import { replyLater } from "../../services/host";
import { displayName, findEntry } from "./atlas-plist";
import type { TextureMaker } from "./bindings";
import type { Atlas, TextureLibrary } from "./library";

const CLASS = SkClass.Atlas;

/** SKTextureAtlas, read from the `.atlasc` folders Xcode compiles. */
export function installTextureAtlases(
  host: SkHost,
  library: TextureLibrary,
  maker: TextureMaker,
): void {
  const atlases = new Map<number, Atlas>();
  const atlasOf = (self: number): Atlas =>
    atlases.get(self) ?? host.invalid("The object is not an SKTextureAtlas");
  host.method(CLASS, true, "atlasNamed:", async (self, args) => {
    const name = host.text(args(0));
    const atlas = await library.atlas(name);
    if (!atlas) return host.invalid(`Texture atlas ${name} can not be found`);
    const pointer = host.alloc(self);
    atlases.set(pointer, atlas);
    return host.autorelease(pointer);
  });
  host.method(CLASS, false, "textureNamed:", (self, args) => {
    const atlas = atlasOf(self),
      name = host.text(args(0));
    const entry = findEntry(atlas.entries, name);
    const image = async () => (entry ? library.image(atlas, entry) : library.missing(name));
    return maker.make(image, { atlas: atlas.name, name })[0];
  });
  host.method(CLASS, false, "textureNames", (self) => {
    const names = new Set(atlasOf(self).entries.map(({ name }) => displayName(name)));
    return host.array([...names].map((name) => host.string(name)));
  });
  const preload = async (loaded: readonly Atlas[], completion: number): Promise<void> => {
    await Promise.all(
      loaded.flatMap((atlas) => atlas.entries.map((entry) => library.image(atlas, entry))),
    );
    await replyLater(host, completion, () => []);
  };
  host.method(CLASS, false, "preloadWithCompletionHandler:", (self, args) =>
    preload([atlasOf(self)], args(0)),
  );
  host.method(CLASS, true, "preloadTextureAtlases:withCompletionHandler:", (_, args) =>
    preload(host.items(args(0)).map(atlasOf), args(1)),
  );
  host.method(CLASS, false, "dealloc", async (self) => {
    atlases.delete(self);
    await host.deallocAs("NSObject", self);
  });
}
