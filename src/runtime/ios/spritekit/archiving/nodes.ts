import { SkClass } from "../constants";
import type { SkHost } from "../host";
import type { NodeContent, NodeState } from "../nodes/node-state";
import type { Sprites } from "../nodes/sprite-bindings";
import type { NodeStore } from "../nodes/store";
import { insertChild, removeAllChildren } from "../nodes/tree";
import { SkCoder } from "./coder";
import { isFields, restoreFields, saveFields } from "./fields";

const CLASS = SkClass.Node;
/** What a node holds beside plain values. */
const NODE_LINKS = new Set([
  "pointer",
  "content",
  "userData",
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
  "font",
  "measured",
  "raster",
  "version",
  "path",
  "mask",
  "view",
]);

/** The objects a node refers to. */
interface Links {
  readonly children: readonly number[];
  readonly userData: number;
  readonly texture: number;
  readonly mask: number;
}

/** Archives and copies nodes with everything below them, but without their running actions. */
export class NodeCoding {
  constructor(
    private readonly host: SkHost,
    private readonly store: NodeStore,
    private readonly sprites: Sprites,
  ) {}

  install(): void {
    const { host, store } = this;
    host.method(CLASS, false, "encodeWithCoder:", (self, args) =>
      this.#encode(store.of(self), new SkCoder(host, args(0))),
    );
    host.method(CLASS, false, "initWithCoder:", async (self, args) => {
      const coder = new SkCoder(host, args(0)),
        node = store.of(self);
      this.#restore(node, await coder.fields(CLASS));
      await this.#connect(node, {
        children: await coder.array("retrove.children"),
        userData: await coder.object("retrove.userData"),
        texture: await coder.object("retrove.texture"),
        mask: await coder.object("retrove.mask"),
      });
      return self;
    });
    host.method(CLASS, false, "copyWithZone:", (self) => this.#copy(store.of(self)));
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
  #links({ children, userData, content }: NodeState): Links {
    return {
      children: children.map(({ pointer }) => pointer),
      userData,
      texture: content?.kind === "sprite" ? content.texture : 0,
      mask: content?.kind === "crop" ? (content.mask?.pointer ?? 0) : 0,
    };
  }
  async #encode(node: NodeState, coder: SkCoder): Promise<void> {
    const { children, userData, texture, mask } = this.#links(node);
    await coder.setFields(this.#save(node));
    await coder.setArray("retrove.children", children);
    await coder.setObject("retrove.userData", userData);
    await coder.setObject("retrove.texture", texture);
    await coder.setObject("retrove.mask", mask);
  }
  /** Sets the objects of a node that has its plain values. */
  async #connect(node: NodeState, { children, userData, texture, mask }: Links): Promise<void> {
    const { host, store } = this,
      { content } = node;
    if (userData) await host.send(node.pointer, "setUserData:", [userData]);
    if (content) await this.#refresh(node, content);
    if (texture) await this.sprites.setTexture(node, texture, false);
    if (mask) await host.send(node.pointer, "setMaskNode:", [mask]);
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
    const { children, userData, texture, mask } = this.#links(source);
    const copies: number[] = [];
    for (const child of children) copies.push(await host.object(child, "copy"));
    const data = userData && (await host.object(userData, "mutableCopy")),
      maskCopy = mask && (await host.object(mask, "copy"));
    await this.#connect(node, { children: copies, userData: data, texture, mask: maskCopy });
    for (const copy of [...copies, data, maskCopy]) if (copy) await host.release(copy);
    return pointer;
  }
}
