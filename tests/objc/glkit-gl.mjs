import {readString} from '../../src/runtime/memory/guest-memory.ts';

/** A scripted GL for GLKit tests: records calls and answers the queries host code makes. */
export function fakeGl(x, answers = {}) {
  const calls = [], uploads = [], sources = [], locations = new Map(), matrices = new Map();
  let next = 1;
  const state = {framebuffer: 0, renderbuffer: 0, width: 0, height: 0};
  const invoke = async (name, words) => {
    calls.push([name, ...words]);
    const [a, b, c] = words;
    switch (name) {
      case '_glGenFramebuffers': case '_glGenRenderbuffers': case '_glGenTextures': case '_glGenBuffers':
        for (let i = 0; i < a; i++) x.write(b + i * 4, next++);
        return 0;
      case '_glBindFramebuffer': state.framebuffer = b; return 0;
      case '_glBindRenderbuffer': state.renderbuffer = b; return 0;
      case '_glGetIntegerv':
        x.write(b, a === 0x8ca6 ? state.framebuffer : a === 0x8ca7 ? state.renderbuffer : answers.integer?.(a) ?? 0);
        return 0;
      case '_glGetRenderbufferParameteriv':
        x.write(c, b === 0x8d42 ? state.width : b === 0x8d43 ? state.height : 0);
        return 0;
      case '_glGetShaderiv': case '_glGetProgramiv': x.write(c, 1); return 0;
      case '_glCreateShader': case '_glCreateProgram': return next++;
      case '_glGetUniformLocation': {
        const name = readString(x.cpu, b);
        if (!locations.has(name)) locations.set(name, 100 + locations.size);
        return locations.get(name);
      }
      case '_glUniformMatrix3fv': case '_glUniformMatrix4fv':
        matrices.set(a, Array.from({length: name.includes('3') ? 9 : 16}, (_, i) => new Float32Array(new Uint32Array([x.read(words[3] + i * 4)]).buffer)[0]));
        return 0;
      case '_glShaderSource': sources.push(readString(x.cpu, x.read(c))); return 0;
      case '_glTexImage2D': uploads.push({target: a, level: b, internalFormat: c, width: words[3], height: words[4], format: words[6], type: words[7], bytes: x.cpu.read(words[8], words[3] * words[4] * (words[6] === 0x1906 ? 1 : 4))}); return 0;
      case '_glCompressedTexImage2D': uploads.push({target: a, level: b, compressedFormat: c, width: words[3], height: words[4], bytes: x.cpu.read(words[7], words[6])}); return 0;
      case '_glGetError': return answers.errors?.shift() ?? 0;
      default: return answers.other?.(name, words) ?? 0;
    }
  };
  return {calls, uploads, sources, locations, matrices, state, invoke, named: (name) => calls.filter(([n]) => n === name)};
}
