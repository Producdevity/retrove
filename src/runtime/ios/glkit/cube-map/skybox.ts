import { GlkClass } from "../constants";
import type { BaseEffects } from "../effect/base-effect";
import { floats, installProperties, scalar } from "../effect/properties";
import { IDENTITY4, MatrixOrder, multiply } from "../math/matrix";
import { newCubeMap } from "./cube-texture";
import { SkyboxDrawing } from "./skybox-drawing";

const CLASS = "GLKSkyboxEffect";

/** GLKSkyboxEffect: a cube map seen from inside a box. */
export function installSkybox({ host, stores }: BaseEffects): void {
  host.hostClass(CLASS, "NSObject");
  const store = installProperties(host, CLASS, [
    { name: "center", kind: "vector3", initial: [0, 0, 0] },
    { name: "xSize", kind: "float", initial: 1 },
    { name: "ySize", kind: "float", initial: 1 },
    { name: "zSize", kind: "float", initial: 1 },
    { name: "label", kind: "copy", initial: 0 },
    { name: "textureCubeMap", kind: "retain", initial: 0, readonly: true },
    { name: "transform", kind: "retain", initial: 0, readonly: true },
  ]);
  const drawings = new Map<number, SkyboxDrawing>();
  host.method(CLASS, false, "init", (self) => {
    store.write(self, "textureCubeMap", newCubeMap({ host, stores }));
    store.write(self, "transform", host.alloc(host.classNamed(GlkClass.Transform)));
    return self;
  });
  const matrix = (self: number, name: string): readonly number[] => {
    const value = floats(stores.transform.read(scalar(store.read(self, "transform")), name));
    return value.length ? value : IDENTITY4;
  };
  host.method(CLASS, false, "prepareToDraw", async (self) => {
    let drawing = drawings.get(self);
    if (!drawing) drawings.set(self, (drawing = new SkyboxDrawing(host)));
    await drawing.prepare({
      matrix: multiply(
        matrix(self, "projectionMatrix"),
        matrix(self, "modelviewMatrix"),
        MatrixOrder.Four,
      ),
      center: floats(store.read(self, "center")),
      size: ["xSize", "ySize", "zSize"].map((name) => scalar(store.read(self, name))),
      texture: scalar(stores.texture.read(scalar(store.read(self, "textureCubeMap")), "name")),
    });
  });
  host.method(CLASS, false, "draw", (self) => drawings.get(self)?.draw());
  host.method(CLASS, false, "dealloc", async (self) => {
    await drawings.get(self)?.dispose();
    drawings.delete(self);
    for (const held of store.discard(self)) await host.release(held);
    host.destroy(self);
  });
}
