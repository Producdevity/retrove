export type VertexArrayObject = WebGLVertexArrayObject | WebGLVertexArrayObjectOES;
export const HandleKind = {
  Buffer: "Buffer",
  Texture: "Texture",
  Framebuffer: "Framebuffer",
  Renderbuffer: "Renderbuffer",
  Shader: "Shader",
  Program: "Program",
  VertexArray: "VertexArray",
  Query: "Query",
  Sync: "Sync",
} as const;
export type HandleKind = (typeof HandleKind)[keyof typeof HandleKind];

interface HandleTypes {
  readonly Buffer: WebGLBuffer;
  readonly Texture: WebGLTexture;
  readonly Framebuffer: WebGLFramebuffer;
  readonly Renderbuffer: WebGLRenderbuffer;
  readonly Shader: WebGLShader;
  readonly Program: WebGLProgram;
  readonly VertexArray: VertexArrayObject;
  readonly Query: WebGLQuery;
  readonly Sync: WebGLSync;
}

/** Guest-visible names for the WebGL objects a context created. */
export class GlesHandles {
  readonly #numbers = new Map<object, number>();
  /** The names the guest got or chose, unlike those of objects that only the driver reported. */
  readonly #owned = new Map<HandleKind, Set<number>>();
  readonly #chosen = new Set<number>();
  /** EXT_debug_label names, which go with the object name for its whole life. */
  readonly #labels = new Map<string, string>();
  readonly #tables: { [Kind in HandleKind]: Map<number, HandleTypes[Kind]> } = {
    Buffer: new Map(),
    Texture: new Map(),
    Framebuffer: new Map(),
    Renderbuffer: new Map(),
    Shader: new Map(),
    Program: new Map(),
    VertexArray: new Map(),
    Query: new Map(),
    Sync: new Map(),
  };
  #next = 1;

  buffer(object: WebGLBuffer | null): number {
    return this.#register(object, HandleKind.Buffer, this.#tables.Buffer);
  }
  texture(object: WebGLTexture | null): number {
    return this.#register(object, HandleKind.Texture, this.#tables.Texture);
  }
  framebuffer(object: WebGLFramebuffer | null): number {
    return this.#register(object, HandleKind.Framebuffer, this.#tables.Framebuffer);
  }
  renderbuffer(object: WebGLRenderbuffer | null): number {
    return this.#register(object, HandleKind.Renderbuffer, this.#tables.Renderbuffer);
  }
  shader(object: WebGLShader | null): number {
    return this.#register(object, HandleKind.Shader, this.#tables.Shader);
  }
  program(object: WebGLProgram | null): number {
    return this.#register(object, HandleKind.Program, this.#tables.Program);
  }

  vertexArray(object: VertexArrayObject | null): number {
    return this.#register(object, HandleKind.VertexArray, this.#tables.VertexArray);
  }

  query(object: WebGLQuery | null): number {
    return this.#register(object, HandleKind.Query, this.#tables.Query);
  }
  sync(object: WebGLSync | null): number {
    return this.#register(object, HandleKind.Sync, this.#tables.Sync);
  }

  /** A name for an object the driver reported; its kind stays unknown unless it is a native one. */
  any(object: object | null): number {
    if (object === null) return 0;
    const existing = this.#numbers.get(object);
    if (existing !== undefined) return existing;
    const handle = this.#unused();
    this.#numbers.set(object, handle);
    this.#classify(handle, object);
    return handle;
  }

  getBuffer(handle: number): WebGLBuffer | null {
    return this.#get(handle, this.#tables.Buffer);
  }
  getTexture(handle: number): WebGLTexture | null {
    return this.#get(handle, this.#tables.Texture);
  }
  getFramebuffer(handle: number): WebGLFramebuffer | null {
    return this.#get(handle, this.#tables.Framebuffer);
  }
  getRenderbuffer(handle: number): WebGLRenderbuffer | null {
    return this.#get(handle, this.#tables.Renderbuffer);
  }
  getShader(handle: number): WebGLShader | null {
    return this.#get(handle, this.#tables.Shader);
  }
  getProgram(handle: number): WebGLProgram | null {
    return this.#get(handle, this.#tables.Program);
  }

  getVertexArray(handle: number): VertexArrayObject | null {
    return this.#get(handle, this.#tables.VertexArray);
  }

  getQuery(handle: number): WebGLQuery | null {
    return this.#get(handle, this.#tables.Query);
  }
  getSync(handle: number): WebGLSync | null {
    return this.#get(handle, this.#tables.Sync);
  }

  is(handle: number, kind: HandleKind): boolean {
    return this.#owned.get(kind)?.has(handle) ?? false;
  }
  /** Whether the guest can bind the name; the kinds of objects have names of their own. */
  known(handle: number, kind: HandleKind): boolean {
    return this.#tables[kind].has(handle);
  }
  /** Gives an object the name the guest chose for it, without a glGen* call. */
  adopt<Kind extends HandleKind>(kind: Kind, handle: number, object: HandleTypes[Kind]): void {
    const table: Map<number, HandleTypes[Kind]> = this.#tables[kind];
    this.#chosen.add(handle);
    this.#numbers.set(object, handle);
    this.#own(handle, kind);
    table.set(handle, object);
  }
  remove(handle: number, kind: HandleKind): void {
    const object = this.#tables[kind].get(handle);
    if (object) this.#numbers.delete(object);
    this.#tables[kind].delete(handle);
    this.#owned.get(kind)?.delete(handle);
    this.#labels.delete(kind + handle);
  }
  label(handle: number, kind: HandleKind): string {
    return this.#labels.get(kind + handle) ?? "";
  }
  setLabel(handle: number, kind: HandleKind, label: string): void {
    if (label) this.#labels.set(kind + handle, label);
    else this.#labels.delete(kind + handle);
  }

  /** The next name that neither a glGen* call nor the guest itself has used. */
  #unused(): number {
    while (this.#chosen.has(this.#next)) this.#next++;
    return this.#next++;
  }
  #own(handle: number, kind: HandleKind): void {
    const names = this.#owned.get(kind) ?? new Set();
    names.add(handle);
    this.#owned.set(kind, names);
  }
  #classify(handle: number, object: object): void {
    if (typeof WebGLBuffer !== "undefined" && object instanceof WebGLBuffer)
      this.#tables.Buffer.set(handle, object);
    else if (typeof WebGLTexture !== "undefined" && object instanceof WebGLTexture)
      this.#tables.Texture.set(handle, object);
    else if (typeof WebGLFramebuffer !== "undefined" && object instanceof WebGLFramebuffer)
      this.#tables.Framebuffer.set(handle, object);
    else if (typeof WebGLRenderbuffer !== "undefined" && object instanceof WebGLRenderbuffer)
      this.#tables.Renderbuffer.set(handle, object);
    else if (typeof WebGLShader !== "undefined" && object instanceof WebGLShader)
      this.#tables.Shader.set(handle, object);
    else if (typeof WebGLProgram !== "undefined" && object instanceof WebGLProgram)
      this.#tables.Program.set(handle, object);
  }
  #register<T extends object>(object: T | null, kind: HandleKind, table: Map<number, T>): number {
    if (object === null) return 0;
    const handle = this.#numbers.get(object) ?? this.#unused();
    this.#numbers.set(object, handle);
    this.#own(handle, kind);
    table.set(handle, object);
    return handle;
  }
  #get<T extends object>(handle: number, table: Map<number, T>): T | null {
    if (!handle) return null;
    const object = table.get(handle);
    if (!object) throw new Error(`Unknown GLES object ${handle}`);
    return object;
  }
}
