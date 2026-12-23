// Linien frei im Raum mit gleichbleibender Breite, vom Gelände verdeckt. Für Lifte und Touren.

const VERTEX = `#version 300 es
in vec3 a_from; in vec3 a_to; in vec3 a_color;
uniform mat4 u_matrix; uniform vec2 u_viewport; uniform float u_width; uniform float u_bias;
out vec3 v_color;
void main() {
  vec4 from = u_matrix * vec4(a_from, 1.0);
  vec4 to = u_matrix * vec4(a_to, 1.0);
  // Teile hinter der Kamera abschneiden
  if (from.w < 1.0 && to.w > 1.0) from = mix(from, to, (1.0 - from.w) / (to.w - from.w));
  else if (to.w < 1.0 && from.w > 1.0) to = mix(to, from, (1.0 - to.w) / (from.w - to.w));
  vec2 along = (to.xy / to.w - from.xy / from.w) * u_viewport;
  along = length(along) > 0.0 ? normalize(along) : vec2(1.0, 0.0);
  float end = float(gl_VertexID / 2), side = float(gl_VertexID % 2) * 2.0 - 1.0;
  vec4 position = mix(from, to, end);
  vec2 across = vec2(-along.y, along.x) * side;
  // Enden leicht überlappen lassen, sonst klaffen Knicke auf
  position.xy += (across + along * (end * 2.0 - 1.0) * 0.4) * u_width / u_viewport * position.w;
  position.z += u_bias;
  gl_Position = position;
  v_color = a_color;
}`;
const FRAGMENT = `#version 300 es
precision mediump float; in vec3 v_color; uniform float u_casing; out vec4 color;
void main() { color = vec4(mix(v_color, vec3(1.0), u_casing), 1.0); }`;
const STRIDE = 9; // Anfang, Ende, Farbe

function createProgram(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  return program;
}

export const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

// lift: um wie viel (Anteil der Entfernung) die Linie vor das Gelände gerückt wird, damit sie
// nicht in vereinfacht gezeichneten Hängen verschwindet.
export function add3dLines(map, { id, before, width, casing, lift, minZoom }) {
  let data = new Float32Array();
  let origin = [0, 0];
  let gpu;

  map.addLayer({
    id,
    type: 'custom',
    renderingMode: '3d',
    onAdd(_, gl) {
      const program = createProgram(gl);
      const vao = gl.createVertexArray();
      const buffer = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      for (const [i, name] of ['a_from', 'a_to', 'a_color'].entries()) {
        const location = gl.getAttribLocation(program, name);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, 3, gl.FLOAT, false, STRIDE * 4, i * 12);
        gl.vertexAttribDivisor(location, 1);
      }
      gl.bindVertexArray(null);
      const uniform = (name) => gl.getUniformLocation(program, name);
      gpu = {
        program, vao, buffer, stale: true,
        matrix: uniform('u_matrix'), viewport: uniform('u_viewport'), bias: uniform('u_bias'),
        width: uniform('u_width'), casing: uniform('u_casing'),
      };
    },
    render(gl, { defaultProjectionData, nearZ, farZ }) {
      if (!data.length || map.getZoom() < minZoom || !map.getTerrain()) return;
      gl.useProgram(gpu.program);
      gl.bindVertexArray(gpu.vao);
      if (gpu.stale) {
        gl.bindBuffer(gl.ARRAY_BUFFER, gpu.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
        gpu.stale = false;
      }
      // Ursprung noch mit voller Genauigkeit in die Matrix einrechnen
      const m = Float64Array.from(defaultProjectionData.mainMatrix);
      for (let i = 0; i < 4; i++) m[12 + i] += m[i] * origin[0] + m[4 + i] * origin[1];
      gl.uniformMatrix4fv(gpu.matrix, false, new Float32Array(m));
      gl.uniform2f(gpu.viewport, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.uniform1f(gpu.bias, ((-2 * farZ * nearZ) / (farZ - nearZ)) * (lift / (1 - lift)));
      gl.disable(gl.CULL_FACE);
      gl.depthFunc(gl.LEQUAL);
      for (const [size, isCasing] of [[casing, 1], [width, 0]]) {
        // Der weiße Rand darf die Linie selbst nicht verdecken, deshalb merkt er sich keine Tiefe.
        gl.depthMask(!isCasing);
        gl.uniform1f(gpu.width, size * map.getPixelRatio());
        gl.uniform1f(gpu.casing, isCasing);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, data.length / STRIDE);
      }
      gl.bindVertexArray(null);
    },
  }, before);

  // segments: [{ from: [LngLat, Höhe], to: [LngLat, Höhe], color: [r, g, b] }]
  return function setSegments(segments) {
    // Relativ zu einem nahen Ursprung rechnen: Die Grafikkarte ist für Weltkoordinaten zu ungenau.
    const start = segments.length
      ? maplibregl.MercatorCoordinate.fromLngLat(segments[0].from[0])
      : { x: 0, y: 0 };
    const nextOrigin = [Math.round(start.x * 1024) / 1024, Math.round(start.y * 1024) / 1024];
    const project = ([lngLat, height]) => {
      const { x, y, z } = maplibregl.MercatorCoordinate.fromLngLat(lngLat, height);
      return [x - nextOrigin[0], y - nextOrigin[1], z];
    };
    const next = new Float32Array(segments.length * STRIDE);
    segments.forEach(({ from, to, color }, i) => next.set([...project(from), ...project(to), ...color], i * STRIDE));
    // Nur neu zeichnen, wenn sich etwas geändert hat, sonst löst "idle" sich endlos selbst aus.
    if (next.length === data.length && next.every((v, i) => v === data[i])) return;
    data = next;
    origin = nextOrigin;
    if (gpu) gpu.stale = true;
    map.triggerRepaint();
  };
}

// Ruft update auf, wenn sich das gezeichnete Gelände geändert hat und die Karte stillsteht.
// Die Berechnung dauert mehrere Bilder lang; während einer Bewegung würde sie ruckeln.
export function onTerrainChange(map, update) {
  let timer;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (map.isMoving() ? soon() : update()), 200);
  };
  map.on('move', soon);
  map.on('sourcedata', ({ sourceId, tile }) => { if (sourceId === 'gelaende' && tile) soon(); });
  map.on('idle', soon);
}
