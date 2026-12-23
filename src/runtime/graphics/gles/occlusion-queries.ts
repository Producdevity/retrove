import { WORD_BYTES } from "../../ios/abi/scalars";
import { read32, write32 } from "../../memory/guest-memory";
import { hasBlit } from "../gl-parameters";
import { signed, words2, words3 } from "./arguments";
import { Completion, whenKnown } from "./completion";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { HandleKind } from "./handles";

const Target = { AnySamplesPassed: 0x8c2f, Conservative: 0x8d6a } as const;
const TARGETS: ReadonlySet<number> = new Set(Object.values(Target));
const QueryName = { Current: 0x8865, Result: 0x8866, Available: 0x8867 } as const;

interface QueryRecord {
  /** The target of the first glBeginQueryEXT, which later ones must repeat. */
  target: number;
  completion: Completion | undefined;
}

/** EXT_occlusion_query_boolean, on WebGL 2 query objects. */
class OcclusionQueries {
  readonly #records = new Map<number, QueryRecord>();
  #active: { readonly target: number; readonly name: number } | undefined;
  constructor(private readonly host: GlesContext) {}

  #gl(): WebGL2RenderingContext | undefined {
    const gl = this.host.gl();
    if (hasBlit(gl)) return gl;
    this.host.setError(Gles.InvalidOperation);
    return undefined;
  }
  generate(count: number, pointer: number): void {
    if (count < 0) return this.host.setError(Gles.InvalidValue);
    const gl = this.#gl();
    if (!gl) return;
    for (let index = 0; index < count; index++) {
      const name = this.host.handles.query(gl.createQuery());
      this.#records.set(name, { target: 0, completion: undefined });
      write32(this.host.cpu, pointer + index * WORD_BYTES, name);
    }
  }
  delete(count: number, pointer: number): void {
    if (count < 0) return this.host.setError(Gles.InvalidValue);
    const gl = this.#gl();
    if (!gl) return;
    for (let index = 0; index < count; index++) {
      const name = read32(this.host.cpu, pointer + index * WORD_BYTES);
      if (!this.#records.delete(name)) continue;
      if (this.#active?.name === name) {
        gl.endQuery(this.#active.target);
        this.#active = undefined;
      }
      gl.deleteQuery(this.host.handles.getQuery(name));
      this.host.handles.remove(name, HandleKind.Query);
    }
  }
  exists(name: number): boolean {
    return Boolean(this.#records.get(name)?.target);
  }
  begin(target: number, name: number): void {
    if (!TARGETS.has(target)) return this.host.setError(Gles.InvalidEnum);
    const gl = this.#gl(),
      record = this.#records.get(name),
      query = record && this.host.handles.getQuery(name);
    if (!gl) return;
    if (this.#active || !query || (record.target && record.target !== target))
      return this.host.setError(Gles.InvalidOperation);
    this.#active = { target, name };
    record.target = target;
    record.completion = new Completion(
      () => gl.isContextLost() || gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) === true,
    );
    gl.beginQuery(target, query);
  }
  end(target: number): void {
    if (!TARGETS.has(target)) return this.host.setError(Gles.InvalidEnum);
    if (this.#active?.target !== target) return this.host.setError(Gles.InvalidOperation);
    this.#active = undefined;
    this.#gl()?.endQuery(target);
  }
  current(target: number, name: number, pointer: number): void {
    if (!TARGETS.has(target) || name !== QueryName.Current)
      return this.host.setError(Gles.InvalidEnum);
    write32(this.host.cpu, pointer, this.#active?.target === target ? this.#active.name : 0);
  }
  answer(name: number, parameter: number, pointer: number): void | Promise<void> {
    const completion = this.#records.get(name)?.completion,
      gl = this.#gl();
    if (!gl) return;
    if (!completion || this.#active?.name === name)
      return this.host.setError(Gles.InvalidOperation);
    const { cpu, handles } = this.host;
    if (parameter === QueryName.Available)
      return whenKnown(completion.check(), (done) => write32(cpu, pointer, Number(done)));
    if (parameter !== QueryName.Result) return this.host.setError(Gles.InvalidEnum);
    const result = (): void => {
      const query = handles.is(name, HandleKind.Query) ? handles.getQuery(name) : null;
      const passed: unknown = query && gl.getQueryParameter(query, gl.QUERY_RESULT);
      write32(cpu, pointer, Number(passed));
    };
    if (completion.done) return result();
    gl.flush();
    return completion.within(Infinity).then(result);
  }
}

export function installOcclusionQueries(host: GlesContext): void {
  const queries = new OcclusionQueries(host);
  host.bind("GenQueriesEXT", (a) => queries.generate(signed(a(0)), a(1)));
  host.bind("DeleteQueriesEXT", (a) => queries.delete(signed(a(0)), a(1)));
  host.bind("IsQueryEXT", (a) => Number(queries.exists(a(0))));
  host.bind("BeginQueryEXT", (a) => queries.begin(...words2(a)));
  host.bind("EndQueryEXT", (a) => queries.end(a(0)));
  host.bind("GetQueryivEXT", (a) => queries.current(...words3(a)));
  host.bind("GetQueryObjectuivEXT", (a) => queries.answer(...words3(a)));
}
