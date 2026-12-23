// Höhenlinien in der 3D-Ansicht.
//
// Als normale Ebene würden die Linien wie eine Folie von oben auf das Gelände gelegt und an
// Wänden in die Länge gezogen. Deshalb ergänzen wir MapLibres Gelände-Shader: Jeder Bildpunkt
// kennt seine Höhe und färbt sich ein, wenn er nahe genug an einer Höhenlinie liegt.
//
// Das greift in MapLibre-Interna ein und ist an die Version in index.html gebunden.
// Passt der Shader nach einem Update nicht mehr, liefert die Funktion null und main.js nimmt
// wieder die normale Ebene.

const VERTEX = [
  ['out float v_fog_depth;', 'out float v_fog_depth;out highp float v_ele;'],
  ['float ele=get_elevation(a_pos3d.xy);', 'float ele=get_elevation(a_pos3d.xy);v_ele=ele;'],
];

const FRAGMENT = [
  ['in float v_fog_depth;', `in float v_fog_depth;
in highp float v_ele;
uniform highp vec3 u_contours; // feiner Abstand, kräftiger Abstand (Meter), Pixeldichte
uniform highp vec4 u_contour_color; // a: Deckkraft
float contourLine(highp float interval, float width) {
  // Wie viele Linienabstände überstreicht ein Bildpunkt?
  highp float density = length(vec2(dFdx(v_ele), dFdy(v_ele))) / interval;
  highp float distance = abs(fract(v_ele / interval - 0.5) - 0.5) / max(density, 1e-7);
  float line = 1.0 - smoothstep(width * 0.5 - 0.5, width * 0.5 + 0.5, distance);
  // Ausblenden, bevor die Linien den Berg verdecken: ab 25 Bildpunkten Abstand, ganz weg bei 8.
  // Ebene Seen nicht komplett einfärben.
  return line * (1.0 - smoothstep(0.04, 0.125, density * u_contours.z)) * smoothstep(1e-6, 1e-5, density);
}`],
  ['1.0-v_texture_pos.y));', `1.0-v_texture_pos.y));
if (u_contours.x > 0.0) {
  float minor = contourLine(u_contours.x, 0.7 * u_contours.z) * 0.4;
  float major = contourLine(u_contours.y, 1.1 * u_contours.z) * 0.65;
  // Das Gelände wird in mehreren Lagen gezeichnet. Mal Deckkraft, sonst hellt jede leere Lage die Linie auf.
  surface_color.rgb = mix(surface_color.rgb, u_contour_color.rgb * surface_color.a, max(minor, major) * u_contour_color.a);
}`],
];

const patch = (source, edits) =>
  edits.every(([find]) => source.includes(find))
    ? edits.reduce((text, [find, replace]) => text.replace(find, () => replace), source)
    : null;

// Direkt nach `new maplibregl.Map(...)` aufrufen, bevor das Gelände zum ersten Mal gezeichnet wird.
export function setupTerrainContours(map) {
  const gl = map.painter?.context?.gl;
  if (!(gl instanceof WebGL2RenderingContext)) return null;

  const patchedShaders = new WeakSet();
  const programs = new Set();
  let values = [0, 0, 1];
  let color = [1, 1, 1, 1];
  let failed = false;

  const upload = (program) => {
    const previous = gl.getParameter(gl.CURRENT_PROGRAM);
    gl.useProgram(program);
    gl.uniform3fv(gl.getUniformLocation(program, 'u_contours'), values);
    gl.uniform4fv(gl.getUniformLocation(program, 'u_contour_color'), color);
    gl.useProgram(previous);
  };

  const { shaderSource, attachShader, linkProgram } = gl;
  gl.shaderSource = (shader, source) => {
    // Nur das sichtbare Gelände hat sowohl u_ele_delta als auch u_fog_matrix (Vertex)
    // bzw. u_fog_ground_blend_opacity (Fragment).
    const isVertex = source.includes('u_ele_delta') && source.includes('v_fog_depth=');
    const isFragment = source.includes('vec4 surface_color=texture(u_texture');
    if (isVertex || isFragment) {
      const patched = failed ? null : patch(source, isVertex ? VERTEX : FRAGMENT);
      if (patched) {
        if (isFragment) patchedShaders.add(shader);
        return shaderSource.call(gl, shader, patched);
      }
      failed = true;
    }
    return shaderSource.call(gl, shader, source);
  };
  gl.attachShader = (program, shader) => {
    if (patchedShaders.has(shader)) programs.add(program);
    return attachShader.call(gl, program, shader);
  };
  gl.linkProgram = (program) => {
    linkProgram.call(gl, program);
    if (programs.has(program)) upload(program);
  };

  return {
    // [fein, kräftig] in Metern oder null zum Ausschalten; Farbe als [rot, grün, blau, Deckkraft] von 0 bis 1
    set(intervals, nextColor) {
      const next = [...(intervals ?? [0, 0]), map.getPixelRatio()];
      if (next.every((v, i) => v === values[i]) && nextColor.every((v, i) => v === color[i])) return;
      values = next;
      color = nextColor;
      programs.forEach(upload);
      map.triggerRepaint();
    },
    get active() { return programs.size > 0 && !failed; },
  };
}
