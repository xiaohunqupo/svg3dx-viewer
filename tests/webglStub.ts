/** Minimal canvas WebGL/2D stubs so Three.js can boot under happy-dom. */

function make2d(canvas: HTMLCanvasElement) {
  const noop = () => {};
  return {
    canvas,
    beginPath: noop,
    closePath: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    clearRect: noop,
    fillText: noop,
    measureText: () => ({ width: 10 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    drawImage: noop,
    getImageData: () => ({
      data: new Uint8ClampedArray(4),
      width: 1,
      height: 1,
    }),
    putImageData: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    setTransform: noop,
    transform: noop,
    moveTo: noop,
    lineTo: noop,
    rect: noop,
    clip: noop,
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    font: "10px sans-serif",
    textAlign: "left",
    textBaseline: "alphabetic",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
  };
}

function makeGl(canvas: HTMLCanvasElement) {
  const noop = () => {};
  const gl: Record<string, unknown> = {
    canvas,
    drawingBufferWidth: 200,
    drawingBufferHeight: 200,
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    HIGH_FLOAT: 0x8df2,
    MEDIUM_FLOAT: 0x8df1,
    LOW_FLOAT: 0x8df0,
    HIGH_INT: 0x8df4,
    MEDIUM_INT: 0x8df3,
    LOW_INT: 0x8df5,
    VENDOR: 0x1f00,
    RENDERER: 0x1f01,
    VERSION: 0x1f02,
    SHADING_LANGUAGE_VERSION: 0x8b8c,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_VERTEX_ATTRIBS: 0x8869,
    MAX_VERTEX_UNIFORM_VECTORS: 0x8dfb,
    MAX_VARYING_VECTORS: 0x8dfc,
    MAX_FRAGMENT_UNIFORM_VECTORS: 0x8dfd,
    MAX_TEXTURE_IMAGE_UNITS: 0x8872,
    MAX_COMBINED_TEXTURE_IMAGE_UNITS: 0x8b4d,
    MAX_CUBE_MAP_TEXTURE_SIZE: 0x851c,
    MAX_RENDERBUFFER_SIZE: 0x84e8,
    MAX_VIEWPORT_DIMS: 0x0d3a,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    TEXTURE_2D: 0x0de1,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    FLOAT: 0x1406,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FRAMEBUFFER: 0x8d40,
    RENDERBUFFER: 0x8d41,
    COLOR_ATTACHMENT0: 0x8ce0,
    DEPTH_ATTACHMENT: 0x8d00,
    DEPTH_COMPONENT16: 0x81a5,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    TRIANGLES: 0x0004,
    DEPTH_TEST: 0x0b71,
    BLEND: 0x0be2,
    CULL_FACE: 0x0b44,
    SCISSOR_TEST: 0x0c11,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ACTIVE_UNIFORMS: 0x8b86,
    ACTIVE_ATTRIBUTES: 0x8b89,
    CURRENT_PROGRAM: 0x8b8d,
    getExtension: (name: string) => {
      if (name.includes("anisotropic")) {
        return { MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff };
      }
      if (name === "WEBGL_lose_context") {
        return { loseContext: noop, restoreContext: noop };
      }
      if (name === "OES_vertex_array_object") {
        return {
          createVertexArrayOES: () => ({}),
          bindVertexArrayOES: noop,
          deleteVertexArrayOES: noop,
        };
      }
      // Return null for unknown extensions so Three.js does not call
      // missing methods on empty objects (e.g. multisampled RTT).
      return null;
    },
    getParameter: (p: number) => {
      if (p === 0x1f00 || p === 0x1f01) return "stub";
      if (p === 0x1f02) return "WebGL 1.0";
      if (p === 0x8b8c) return "WebGL GLSL ES 1.0";
      if (p === 0x0d3a) return [8192, 8192];
      if (p === 0x84ff) return 16;
      return 8192;
    },
    getShaderPrecisionFormat: () => ({
      rangeMin: 127,
      rangeMax: 127,
      precision: 23,
    }),
    getContextAttributes: () => ({
      alpha: true,
      depth: true,
      stencil: false,
      antialias: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: "default",
      failIfMajorPerformanceCaveat: false,
    }),
    isContextLost: () => false,
    checkFramebufferStatus: () => 0x8cd5,
    getShaderParameter: (_shader: unknown, pname: number) => {
      // COMPILE_STATUS
      if (pname === 0x8b81) return true;
      return 0;
    },
    getProgramParameter: (_program: unknown, pname: number) => {
      // LINK_STATUS
      if (pname === 0x8b81 || pname === 0x8b82) return true;
      // ACTIVE_UNIFORMS / ACTIVE_ATTRIBUTES — empty program is enough for tests.
      if (pname === 0x8b86 || pname === 0x8b89) return 0;
      return 0;
    },
    getShaderInfoLog: () => "",
    getProgramInfoLog: () => "",
    getActiveUniform: () => ({
      name: "stub",
      size: 1,
      type: 0x1406,
    }),
    getActiveAttrib: () => ({
      name: "stub",
      size: 1,
      type: 0x1406,
    }),
    getAttribLocation: () => 0,
    getUniformLocation: () => ({}),
    createTexture: () => ({}),
    createBuffer: () => ({}),
    createFramebuffer: () => ({}),
    createRenderbuffer: () => ({}),
    createShader: () => ({}),
    createProgram: () => ({}),
    createVertexArray: () => ({}),
  };
  return new Proxy(gl, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      if (typeof prop === "string") {
        // WebGL enum constants are SCREAMING_SNAKE; never return functions for them.
        if (/^[A-Z0-9_]+$/.test(prop)) return 0;
        if (
          prop.startsWith("get") ||
          prop.startsWith("is") ||
          prop.startsWith("check")
        ) {
          return () => 0;
        }
        if (prop.startsWith("create")) return () => ({});
        return noop;
      }
      return undefined;
    },
  });
}

let installed = false;

/** Idempotent canvas getContext stub for viewer integration tests. */
export function installCanvasContextStub(): void {
  if (installed) return;
  installed = true;
  const proto = HTMLCanvasElement.prototype as HTMLCanvasElement & {
    getContext: (
      type: string,
      attrs?: unknown
    ) => RenderingContext | null;
  };
  const orig = proto.getContext;
  proto.getContext = function (
    this: HTMLCanvasElement,
    type: string,
    attrs?: unknown
  ) {
    const t = String(type);
    if (t.includes("webgl")) return makeGl(this) as unknown as RenderingContext;
    if (t === "2d") return make2d(this) as unknown as RenderingContext;
    return orig.call(this, type as "2d", attrs as CanvasRenderingContext2DSettings);
  };
}
