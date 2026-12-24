/** The little that a scene of flat, slightly bent sheets needs from the graphics chip. No library. */

export type Mat = Float32Array

export function mul(a: Mat, b: Mat): Mat {
  const o = new Float32Array(16)
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3]
  return o
}

/** Turns about x (pitch), then y (yaw), then z (roll), scales, and moves. */
export function place(x: number, y: number, z: number, pitch = 0, yaw = 0, roll = 0, scale = 1): Mat {
  const [sx, cx, sy, cy, sz, cz] = [pitch, yaw, roll].flatMap((v) => [Math.sin(v), Math.cos(v)])
  const s = scale
  return new Float32Array([
    s * cz * cy, s * sz * cy, -s * sy, 0,
    s * (cz * sy * sx - sz * cx), s * (sz * sy * sx + cz * cx), s * cy * sx, 0,
    s * (cz * sy * cx + sz * sx), s * (sz * sy * cx - cz * sx), s * cy * cx, 0,
    x, y, z, 1,
  ])
}

export function through(m: Mat, x: number, y: number, z: number): [number, number, number] {
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]
}

/** Looks straight down the z axis from (x, y, z). `sx` and `sy` move the picture's centre, as a shifted lens does. */
export function camera(x: number, y: number, z: number, tan: number, aspect: number, sx: number, sy: number): Mat {
  const near = 0.05
  const far = 30
  const p = new Float32Array(16)
  p[0] = 1 / (tan * aspect)
  p[5] = 1 / tan
  p[8] = -sx
  p[9] = -sy
  p[10] = (far + near) / (near - far)
  p[11] = -1
  p[14] = (2 * far * near) / (near - far)
  return mul(p, place(-x, -y, -z))
}

const VERTEX = `#version 300 es
in vec2 at;
uniform mat4 view, model;
uniform vec2 size;
uniform float bend, wave;
out vec2 uv;
out vec3 world, normal;
float lift(vec2 p) { return bend * (p.x * p.x * 1.1 + p.y * p.y * .5 + p.x * p.y * .7) + wave * sin(p.x * 3.1 + p.y * 2.3); }
void main() {
  vec2 p = at * size;
  float h = lift(p), e = .01;
  vec3 n = normalize(vec3(h - lift(p + vec2(e, 0.)), h - lift(p + vec2(0., e)), e));
  vec4 w = model * vec4(p, h, 1.);
  uv = at + .5;
  world = w.xyz;
  normal = mat3(model) * n;
  gl_Position = view * w;
}`

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
in vec3 world, normal;
uniform sampler2D art, ink, artBack, inkBack;
uniform int kind;
uniform vec3 lamp, eye;
uniform vec2 size;
uniform float radius, power, ambient, open, seen;
uniform vec4 cut[2];
uniform vec2 rise;
uniform vec4 shade;
uniform vec2 shadeTurn;
out vec4 color;
const vec3 DESK = vec3(.0824, .098, .0745), LIME = vec3(.835, .961, .376);
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float box(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.)) + min(max(d.x, d.y), 0.); }
void main() {
  float far = distance(world.xy, lamp.xy);
  float spot = smoothstep(radius, radius * .3, far) * power;
  float ring = smoothstep(.09, .0, abs(far - radius * .92)) * power;
  if (kind == 1) {
    vec2 g = abs(fract(world.xy * 6.5) - .5) / fwidth(world.xy * 6.5);
    float rule = 1. - min(min(g.x, g.y), 1.);
    vec3 c = DESK + vec3(.055, .064, .048) * rule * .55;
    float pool = exp(-far * far / (radius * radius * 2.2)) * power;
    c += vec3(.10, .12, .055) * pool * (.8 + rule);
    vec2 q = world.xy - shade.xy;
    q = vec2(q.x * shadeTurn.x + q.y * shadeTurn.y, -q.x * shadeTurn.y + q.y * shadeTurn.x);
    c *= 1. - .72 * smoothstep(.3, -.16, box(q, shade.zw)) * seen;
    c = mix(c, DESK, smoothstep(1.6, 3.4, length(world.xy - eye.xy)));
    color = vec4(c + (hash(gl_FragCoord.xy) - .5) / 255., 1.);
    return;
  }
  bool face = gl_FrontFacing;
  vec2 t = face ? uv : vec2(1. - uv.x, uv.y);
  vec3 n = normalize(face ? normal : -normal), l = normalize(lamp - world), v = normalize(eye - world);
  vec3 base = face ? texture(art, t, -.7).rgb : texture(artBack, t, -.7).rgb;
  float lit = max(dot(n, l), 0.);
  if (kind == 0) {
    float marked = face ? texture(ink, t).r : texture(inkBack, t).r;
    base *= 1. + (hash(floor(uv * size * 700.)) - .5) * .035;
    vec3 c = base * (ambient * (.72 + .28 * n.z) + spot * (.2 + .34 * lit));
    c += base * LIME * ring * .07;
    c = mix(c, base * LIME * 1.02, marked * smoothstep(.12, .75, spot) * open);
    c += pow(max(dot(n, normalize(l + v)), 0.), 40.) * spot * .06;
    if (face) for (int i = 0; i < 2; i++) {
      float up = rise[i];
      if (up > .001) {
        vec2 p = (uv - .5) * size - cut[i].xy;
        c *= 1. - .62 * smoothstep(.02 + up * .5, -.01 - up * .12, box(p + vec2(-.12, .28) * up, cut[i].zw));
        c = mix(c, vec3(.16, .18, .12), smoothstep(.0015, -.0015, box(p, cut[i].zw)) * min(up * 40., 1.) * .8);
      }
    }
    color = vec4(c, 1.);
  } else {
    // Cards carry their own colours, so the lamp only shades them.
    float sheen = pow(max(dot(n, normalize(l + v)), 0.), 24.);
    color = vec4(base * (.62 + .42 * max(n.z, 0.)) + sheen * .08, 1.);
  }
}`

export interface Texture {
  t: WebGLTexture
}
export type Values = Record<string, number | number[] | Mat>

export function start(gl: WebGL2RenderingContext) {
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, source)
    gl.compileShader(s)
    gl.attachShader(program, s)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error([gl.getProgramInfoLog(program), ...gl.getAttachedShaders(program)!.map((s) => gl.getShaderInfoLog(s))].join('\n'))
  gl.useProgram(program)

  const N = 28
  const points: number[] = []
  const order: number[] = []
  for (let y = 0; y <= N; y++)
    for (let x = 0; x <= N; x++) {
      points.push(x / N - 0.5, y / N - 0.5)
      const i = y * (N + 1) + x
      if (x < N && y < N) order.push(i, i + 1, i + N + 1, i + 1, i + N + 2, i + N + 1)
    }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(order), gl.STATIC_DRAW)
  const at = gl.getAttribLocation(program, 'at')
  gl.enableVertexAttribArray(at)
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0)
  gl.enable(gl.DEPTH_TEST)
  ;['art', 'ink', 'artBack', 'inkBack'].forEach((n, i) => gl.uniform1i(gl.getUniformLocation(program, n), i))

  const places = new Map<string, WebGLUniformLocation | null>()
  const where = (n: string) => {
    if (!places.has(n)) places.set(n, gl.getUniformLocation(program, n))
    return places.get(n)!
  }
  const set = (values: Values) => {
    for (const [n, v] of Object.entries(values)) {
      if (n === 'kind') gl.uniform1i(where(n), v as number)
      else if (typeof v === 'number') gl.uniform1f(where(n), v)
      else if (v instanceof Float32Array) gl.uniformMatrix4fv(where(n), false, v)
      else if (n === 'cut') gl.uniform4fv(where(n), v)
      else if (v.length === 2) gl.uniform2fv(where(n), v)
      else if (v.length === 3) gl.uniform3fv(where(n), v)
      else gl.uniform4fv(where(n), v)
    }
  }

  const sharp = gl.getExtension('EXT_texture_filter_anisotropic')
  const texture = (source: HTMLCanvasElement): WebGLTexture => {
    const t = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8)
    // The picture is on the graphics chip now, so the drawing's memory can go.
    source.width = source.height = 0
    return t
  }

  const draw = (textures: WebGLTexture[], values: Values) => {
    textures.forEach((t, i) => {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, t)
    })
    set(values)
    gl.drawElements(gl.TRIANGLES, order.length, gl.UNSIGNED_SHORT, 0)
  }
  return { set, draw, texture }
}
