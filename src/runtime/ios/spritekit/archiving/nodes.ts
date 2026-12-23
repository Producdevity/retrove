import { SkClass } from "../constants";
import type { SkHost } from "../host";
import type { NodeContent, NodeState } from "../nodes/node-state";
import type { Physics } from "../physics/worlds";
import type { Sprites } from "../nodes/sprite-bindings";
import type { NodeStore } from "../nodes/store";
import { insertChild, removeAllChildren } from "../nodes/tree";
import { EMITTER_SEQUENCES, type EmitterContent } from "../particles/emitter";
import { SkCoder } from "./coder";
import { isFields, restoreFields, saveFields } from "./fields";
import { restoreXcodeEmitter, restoreXcodeNode, xcodeEmitterObjects } from "./xcode";

const CLASS = SkClass.Node;
/** What a node holds beside plain values. */
const NODE_LINKS = new Set([
  "pointer",
  "content",
  "userData",
  "body",
  "parent",
  "children",
  "actions",
  "world",
]);
/** Objects, and what follows from other fields. */
const CONTENT_LINKS = new Set([
  "kind",
  "texture",
  "skin",
  "filtered",
  "font",
  "measured",
  "raster",
  "version",
  "path",
  "mask",
  "view",
  "physics",
  "action",
  "sequences",
  "target",
  "particles",
  "made",
  "due",
]);

/** The objects a node refers to. */
interface Links {
  readonly children: readonly number[];
  readonly userData: number;
  readonly texture: number;
  readonly mask: number;
  readonly body: number;
  readonly physicsWorld: number;
  /** Object properties of an emitter by their setters. */
  readonly emitter: Readonly<Record<string, number>>;
}

const EMITTER_SETTERS = {
  particleColorSequence: "setParticleColorSequence:",
  particleColorBlendFactorSequence: "setParticleColorBlendFactorSequence:",
  particleAlphaSequence: "setParticleAlphaSequence:",
  particleScaleSequence: "setParticleScaleSequence:",
} as const;
const TEXTURE_SETTER = "setParticleTexture:";
const ACTION_SETTER = "setParticleAction:";
function emitterObjects({ texture, action, sequences }: EmitterContent): Links["emitter"] {
  return {
    [TEXTURE_SETTER]: texture,
    [ACTION_SETTER]: action,
    ...Object.fromEntries(
      EMITTER_SEQUENCES.map((name) => [EMITTER_SETTERS[name], sequences[name]?.pointer ?? 0]),
    ),
  };
}
async function decodeEmitter(coder: SkCoder): Promise<Links["emitter"]> {
  const objects: Record<string, number> = {};
  for (const setter of [TEXTURE_SETTER, ACTION_SETTER, ...Object.values(EMITTER_SETTERS)])
    objects[setter] = await coder.object(`retrove.${setter}`);
  return objects;
}

/** Whether the keys that SpriteKit itself uses for this kind of node are known. */
const readsFromXcode = ({ content }: NodeState) => !content || content.kind === "emitter";

/** Archives and copies nodes with everything below them, but without their running actions. */
export class NodeCoding {
  constructor(
    private readonly host: SkHost,
    private readonly store: NodeStore,
    private readonly sprites: Sprites,
    private readonly physics: Physics,
  ) {}

  install(): void {
    const { host, store } = this;
    host.method(CLASS, false, "encodeWithCoder:", (self, args) =>
      this.#encode(store.of(self), new SkCoder(host, args(0))),
    );
    host.method(CLASS, false, "initWithCoder:", async (self, args) => {
      const coder = new SkCoder(host, args(0)),
        node = store.of(self);
      if (readsFromXcode(node) && !(await coder.native())) await this.#decodeXcode(node, coder);
      else await this.#decode(node, coder);
      return self;
    });
    host.method(CLASS, false, "copyWithZone:", (self) => this.#copy(store.of(self)));
  }
  async #decode(node: NodeState, coder: SkCoder): Promise<void> {
    const { registry, memory } = this.host.core;
    const name = registry.classes.get(memory.read(node.pointer))?.name ?? CLASS;
    this.#restore(node, await coder.fields(name));
    await this.#connect(node, {
      children: await coder.array("retrove.children"),
      userData: await coder.object("retrove.userData"),
      texture: await coder.object("retrove.texture"),
      mask: await coder.object("retrove.mask"),
      body: await coder.object("retrove.physicsBody"),
      physicsWorld: await coder.object("retrove.physicsWorld"),
      emitter: node.content?.kind === "emitter" ? await decodeEmitter(coder) : {},
    });
  }
  async #decodeXcode(node: NodeState, coder: SkCoder): Promise<void> {
    const { content } = node;
    await restoreXcodeNode(node, coder);
    if (content?.kind === "emitter") await restoreXcodeEmitter(content, coder);
    await this.#connect(node, {
      children: await coder.array("_children"),
      userData: await coder.object("_userData"),
      texture: 0,
      mask: 0,
      body: 0,
      physicsWorld: 0,
      emitter: content ? await xcodeEmitterObjects(coder) : {},
    });
  }
  #save({ content, ...node }: NodeState): Record<string, unknown> {
    return {
      ...saveFields(node, NODE_LINKS),
      ...(content && { content: saveFields(content, CONTENT_LINKS) }),
    };
  }
  #restore(node: NodeState, fields: Readonly<Record<string, unknown>>): void {
    if (typeof fields["name"] === "string") node.name = fields["name"];
    restoreFields(node, fields, NODE_LINKS);
    if (node.content && isFields(fields["content"]))
      restoreFields(node.content, fields["content"], CONTENT_LINKS);
  }
  #links({ children, userData, body, content }: NodeState): Links {
    return {
      children: children.map(({ pointer }) => pointer),
      userData,
      texture: content?.kind === "sprite" ? content.texture : 0,
      mask: content?.kind === "crop" ? (content.mask?.pointer ?? 0) : 0,
      body: body?.pointer ?? 0,
      physicsWorld: content?.kind === "scene" ? (content.physics?.pointer ?? 0) : 0,
      emitter: content?.kind === "emitter" ? emitterObjects(content) : {},
    };
  }
  async #encode(node: NodeState, coder: SkCoder): Promise<void> {
    const { children, userData, texture, mask, body, physicsWorld, emitter } = this.#links(node);
    await coder.setFields(this.#save(node));
    await coder.setArray("retrove.children", children);
    await coder.setObject("retrove.userData", userData);
    await coder.setObject("retrove.texture", texture);
    await coder.setObject("retrove.mask", mask);
    await coder.setObject("retrove.physicsBody", body);
    await coder.setObject("retrove.physicsWorld", physicsWorld);
    for (const [setter, object] of Object.entries(emitter))
      await coder.setObject(`retrove.${setter}`, object);
  }
  /** Sets the objects of a node that has its plain values. */
  async #connect(
    node: NodeState,
    { children, userData, texture, mask, body, physicsWorld, emitter }: Links,
  ): Promise<void> {
    const { host, store } = this,
      { content } = node;
    if (userData) await host.send(node.pointer, "setUserData:", [userData]);
    if (content) await this.#refresh(node, content);
    if (texture) await this.sprites.setTexture(node, texture, false);
    if (mask) await host.send(node.pointer, "setMaskNode:", [mask]);
    for (const [setter, object] of Object.entries(emitter))
      if (object) await host.send(node.pointer, setter, [object]);
    if (body) await host.send(node.pointer, "setPhysicsBody:", [body]);
    if (physicsWorld) await this.physics.adopt(node, physicsWorld);
    for (const child of children) insertChild(host, node, store.of(child));
  }
  /** Rebuilds what follows from plain values. */
  async #refresh({ pointer }: NodeState, content: NodeContent): Promise<void> {
    const { host } = this;
    if (content.kind === "label") {
      content.version++;
      await host.send(pointer, "setFontName:", [host.string(content.fontName)]);
    } else if (content.kind === "shape") {
      content.version++;
      if (content.segments.length) {
        const previous = content.path;
        content.path = host.graphics().createPath(content.segments);
        if (previous) await host.graphics().release(previous);
      }
    }
  }
  /** A new node of the same class, owned by the caller. */
  async #copy(source: NodeState): Promise<number> {
    const { host, store } = this;
    const pointer = await host.object(host.alloc(host.read(source.pointer)), "init"),
      node = store.of(pointer);
    // A subclass may build its children in init, which the copied ones replace.
    await removeAllChildren(host, node);
    this.#restore(node, this.#save(source));
    const { children, userData, texture, mask, body, physicsWorld, emitter } = this.#links(source);
    const copies: number[] = [];
    for (const child of children) copies.push(await host.object(child, "copy"));
    const data = userData && (await host.object(userData, "mutableCopy")),
      maskCopy = mask && (await host.object(mask, "copy")),
      bodyCopy = body && (await host.object(body, "copy")),
      worldCopy = physicsWorld && this.physics.copyWorld(physicsWorld);
    await this.#connect(node, {
      children: copies,
      userData: data,
      texture,
      mask: maskCopy,
      body: bodyCopy,
      physicsWorld: worldCopy,
      emitter,
    });
    if (node.content?.kind === "emitter" && source.content?.kind === "emitter")
      node.content.target = source.content.target;
    for (const copy of [...copies, data, maskCopy, bodyCopy, worldCopy])
      if (copy) await host.release(copy);
    return pointer;
  }
}
