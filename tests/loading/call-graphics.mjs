/** A WebGL context that draws nothing and calls `flushed` when the guest flushes. */
export function fakeGraphics(flushed) {
  const nothing = () => undefined, location = {}, canvas = {width: 480, height: 320, style: {}, addEventListener: nothing, removeEventListener: nothing};
  const known = {
    canvas, isContextLost: () => false, flush: flushed, getError: () => 0, getParameter: () => null, getExtension: () => null,
    createBuffer: () => ({}), createProgram: () => ({}), getUniformLocation: () => location,
  };
  for (const name of ['useProgram', 'bindBuffer', 'bufferData', 'bufferSubData', 'enableVertexAttribArray', 'enable', 'uniform4f', 'uniform4fv',
    'uniformMatrix4fv', 'vertexAttribPointer', 'drawElements', 'deleteBuffer', 'deleteProgram'])
    known[name] = nothing;
  return known;
}
