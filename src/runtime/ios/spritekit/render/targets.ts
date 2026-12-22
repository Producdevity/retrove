/** A texture that can be drawn into. */
export class RenderTarget {
  constructor(
    readonly texture: WebGLTexture,
    readonly framebuffer: WebGLFramebuffer,
    readonly width: number,
    readonly height: number,
  ) {}
}

function createTarget(gl: WebGL2RenderingContext, width: number, height: number): RenderTarget {
  const texture = gl.createTexture(),
    framebuffer = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  return new RenderTarget(texture, framebuffer, width, height);
}

/** Render targets that are used again by later groups and frames. */
export class TargetPool {
  readonly #free: RenderTarget[] = [];
  constructor(private readonly gl: WebGL2RenderingContext) {}

  acquire(width: number, height: number): RenderTarget {
    const { gl } = this;
    for (let target = this.#free.pop(); target; target = this.#free.pop()) {
      if (target.width === width && target.height === height) return target;
      gl.deleteFramebuffer(target.framebuffer);
      gl.deleteTexture(target.texture);
    }
    return createTarget(gl, width, height);
  }
  release(target: RenderTarget): void {
    this.#free.push(target);
  }
}
