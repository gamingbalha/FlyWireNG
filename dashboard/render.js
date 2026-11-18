// Draws every neuron as a glowing point at its soma. A neuron flashes when it
// spikes and fades with tau ~150 ms (computed on the GPU from its last spike time).

const VS = `#version 300 es
in vec2 aPos; in float aGroup; in float aLast; in float aBig;
uniform vec2 uScale; uniform float uNow; uniform float uSize; uniform vec3 uColors[16];
out vec3 vColor; out float vAlpha;
void main() {
  gl_Position = vec4(aPos * uScale, 0.0, 1.0);
  float flash = exp(-max(uNow - aLast, 0.0) / 0.15);
  vColor = uColors[int(aGroup + 0.5)];
  vAlpha = (0.06 + 0.1 * aBig) + 0.94 * flash;
  gl_PointSize = uSize * (1.0 + 1.6 * flash) * (1.0 + 1.2 * aBig);
}`;

const FS = `#version 300 es
precision mediump float;
in vec3 vColor; in float vAlpha; out vec4 o;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = dot(d, d) * 4.0;
  if (r > 1.0) discard;
  float a = vAlpha * (1.0 - r);
  o = vec4(vColor * a, a);
}`;

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function shader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

// big: optional Uint8Array, 1 = draw larger (input, motor and dopamine neurons)
export function createRenderer(canvas, pos, groupOf, colors, big = null) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true });
  if (!gl) throw new Error("WebGL2 nicht verfügbar");
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl, gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, shader(gl, gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);

  const n = groupOf.length;
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const attr = (name, data, size, usage) => {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    const loc = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    return buf;
  };
  attr("aPos", pos, 2, gl.STATIC_DRAW);
  attr("aGroup", Float32Array.from(groupOf), 1, gl.STATIC_DRAW);
  attr("aBig", big ? Float32Array.from(big) : new Float32Array(groupOf.length), 1, gl.STATIC_DRAW);
  const last = new Float32Array(n).fill(-1e3);
  const lastBuf = attr("aLast", last, 1, gl.DYNAMIC_DRAW);

  const u = (name) => gl.getUniformLocation(prog, name);
  const pal = colors.flatMap(hexToRgb);
  while (pal.length < 48) pal.push(0.4, 0.4, 0.4);
  gl.uniform3fv(u("uColors"), new Float32Array(pal.slice(0, 48)));

  // extents of the brain, to fit it into the canvas
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx = Math.max(mx, Math.abs(pos[2 * i])); my = Math.max(my, Math.abs(pos[2 * i + 1])); }

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE); // additive glow
  const t0 = performance.now();
  let dirty = true;

  return {
    flash(spikes) {
      const now = (performance.now() - t0) / 1000;
      for (let k = 0; k < spikes.length; k++) last[spikes[k]] = now;
      dirty = dirty || spikes.length > 0;
    },
    draw() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const fit = 0.94 * Math.min(w / mx, h / my);
      gl.uniform2f(u("uScale"), fit / w, fit / h);
      gl.uniform1f(u("uNow"), (performance.now() - t0) / 1000);
      gl.uniform1f(u("uSize"), Math.max(1.5, 1.6 * dpr * Math.min(w, h) / 900));
      if (dirty) { gl.bindBuffer(gl.ARRAY_BUFFER, lastBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, last); dirty = false; }
      gl.drawArrays(gl.POINTS, 0, n);
    },
  };
}
