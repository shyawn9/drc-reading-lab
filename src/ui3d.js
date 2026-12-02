// Small 3D drawing kit for the DRC Reading Lab: crisp text, enclosed panels, fill tiles and signal pipes.
import * as THREE from 'three';

export const C = {
  bg: '#0a0d16', panel: '#111727', panelHi: '#182036', line: '#2c3554', lineHi: '#56628f',
  text: '#eef1fa', muted: '#8b95b3', faint: '#4a5474',
  visual: '#6fe3ff', lexical: '#ffb547', gpc: '#ff5aa0', pool: '#ff8774', inhib: '#8f93ff', ok: '#6dfc9f', ext: '#42f5c8',
};
export const col = c => new THREE.Color(C[c] || c);
const FONTS = { ui: '"Space Grotesk", "Noto Sans", system-ui, sans-serif', mono: '"JetBrains Mono", ui-monospace, monospace', ipa: '"Noto Sans", system-ui, sans-serif' };

// ---- text -------------------------------------------------------------------------------------
const texCache = new Map(); const labels = new Set();
let maxAniso = 4;
export function setMaxAnisotropy(n) { maxAniso = n; }
function textTexture(text, font, weight) {
  const key = font + weight + '|' + text;
  let t = texCache.get(key); if (t) return t;
  const px = 72, c = document.createElement('canvas'), x = c.getContext('2d');
  const f = `${weight} ${px}px ${FONTS[font] || font}`;
  x.font = f; const w = Math.max(8, Math.ceil(x.measureText(text).width) + 12);
  c.width = w; c.height = 100;
  const y = c.getContext('2d'); y.font = f; y.fillStyle = '#fff'; y.textBaseline = 'middle'; y.textAlign = 'center'; y.fillText(text, w / 2, 54);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = maxAniso; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
  t = { tex, aspect: w / 100 }; texCache.set(key, t); return t;
}
const unitPlane = new THREE.PlaneGeometry(1, 1);
// every label starts with a 1×1 texture, so swapping in real text never needs a shader re-check
const blankTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 0]), 1, 1); blankTex.needsUpdate = true;
export function makeLabel(text, { size = 0.4, color = C.text, font = 'ui', weight = 600, align = 'center', opacity = 1 } = {}) {
  const g = new THREE.Group();
  const m = new THREE.Mesh(unitPlane, new THREE.MeshBasicMaterial({ map: blankTex, transparent: true, depthWrite: false, color: col(color), opacity }));
  m.renderOrder = 5; g.add(m);
  const st = { text: null, size, font, weight, align, w: 0, k: 1, aspect: 1 };
  const layout = () => { st.w = size * st.k * st.aspect * 1.39; m.scale.set(st.w, size * st.k * 1.39, 1); m.position.x = align === 'left' ? st.w / 2 : align === 'right' ? -st.w / 2 : 0; };
  g.setText = t => {
    t = String(t); if (t === st.text) return g; st.text = t;
    if (!t) { m.visible = false; return g; }
    const { tex, aspect } = textTexture(t, font, weight);
    m.visible = true; m.material.map = tex; st.aspect = aspect; layout(); return g;
  };
  g.setScale = k => { if (k !== st.k) { st.k = k; layout(); } return g; };
  g.refresh = () => { const t = st.text; st.text = null; g.setText(t ?? ''); };
  g.setColor = c => { m.material.color.copy(c.isColor ? c : col(c)); return g; };
  g.setOpacity = o => { m.material.opacity = o; m.visible = o > 0.01 && !!st.text; return g; };
  g.width = () => st.w; g.mesh = m;
  g.setText(text); labels.add(g); return g;
}
export function refreshLabels() { for (const t of texCache.values()) t.tex.dispose(); texCache.clear(); for (const l of labels) l.refresh(); }

// ---- panels -----------------------------------------------------------------------------------
export function rrShape(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2; r = Math.min(r, w / 2, h / 2);
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
export function makePlate(w, h, { r = 0.12, color = C.panel, opacity = 1 } = {}) {
  const m = new THREE.Mesh(new THREE.ShapeGeometry(rrShape(w, h, r), 6), new THREE.MeshBasicMaterial({ color: col(color), transparent: true, opacity, depthWrite: false }));
  return m;
}
// A bordered rounded panel: border plate behind, fill plate in front.
export function makeBox(w, h, { r = 0.14, border = 0.035, fill = C.panel, stroke = C.line, ro = 2 } = {}) {
  const g = new THREE.Group();
  const b = makePlate(w, h, { r, color: stroke }), f = makePlate(w - 2 * border, h - 2 * border, { r: Math.max(0.02, r - border), color: fill });
  b.renderOrder = ro; f.renderOrder = ro + 0.1; f.position.z = 0.002; g.add(b, f);
  g.border = b; g.fill = f; g.w = w; g.h = h;
  g.setStroke = c => { b.material.color.copy(c.isColor ? c : col(c)); return g; };
  g.setFill = c => { f.material.color.copy(c.isColor ? c : col(c)); return g; };
  return g;
}

// A unit drawn as a tile whose fill level is its activation. Border, background and fill are one mesh
// (a rounded rectangle drawn in the fragment shader), so a tile costs a single draw call plus its label.
const tileVS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const tileFS = `
uniform vec2 uSize; uniform float uR, uB, uLevel; uniform vec3 uStroke, uBg, uFill; varying vec2 vUv;
float sdRR(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
void main(){
  vec2 p = (vUv - 0.5) * uSize; float d = sdRR(p, uSize * 0.5, uR); float aa = fwidth(d) * 0.75;
  float inside = 1.0 - smoothstep(-aa, aa, d), inner = 1.0 - smoothstep(-aa, aa, d + uB);
  float y0 = -uSize.y * 0.5 + uB + 0.02, top = y0 + uLevel * (uSize.y - 2.0 * uB - 0.04);
  float filled = (1.0 - smoothstep(top - aa, top + aa, p.y)) * step(0.0008, uLevel) * step(abs(p.x), uSize.x * 0.5 - uB - 0.02);
  gl_FragColor = vec4(mix(uStroke, mix(uBg, uFill, filled * 0.88), inner), inside);
}`;
export class Tile {
  constructor({ w = 1, h = 1.2, text = '', font = 'mono', size = 0.6, weight = 600, color = C.visual, r = 0.1 } = {}) {
    this.w = w; this.h = h; this.group = new THREE.Group();
    const u = { uSize: { value: new THREE.Vector2(w, h) }, uR: { value: r }, uB: { value: 0.035 }, uLevel: { value: 0 }, uStroke: { value: col(C.line) }, uBg: { value: col(C.bg) }, uFill: { value: col(color) } };
    this.u = u;
    const m = new THREE.Mesh(unitPlane, new THREE.ShaderMaterial({ vertexShader: tileVS, fragmentShader: tileFS, uniforms: u, transparent: true, depthWrite: false }));
    m.scale.set(w, h, 1); m.renderOrder = 2;
    this.box = { setStroke: c => { u.uStroke.value.copy(c.isColor ? c : col(c)); return this.box; } };
    this.label = makeLabel(text, { size, font, weight }); this.label.position.z = 0.01;
    this.group.add(m, this.label);
    this.level = 0;
  }
  set(level, color) {
    this.level = level; this.u.uLevel.value = Math.max(0, Math.min(1, level));
    if (color) this.u.uFill.value.copy(color);
    return this;
  }
}

// ---- pipes ------------------------------------------------------------------------------------
// One shared tube bent on the GPU along a cubic Bézier, so endpoints can move every frame for free.
const SEG = 40, RAD = 8;
const pipeGeo = (() => {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= SEG; i++) for (let j = 0; j <= RAD; j++) { pos.push(i / SEG, (j / RAD) * Math.PI * 2, 0); uv.push(i / SEG, j / RAD); }
  for (let i = 0; i < SEG; i++) for (let j = 0; j < RAD; j++) { const a = i * (RAD + 1) + j, b = a + RAD + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
})();
const pipeVS = `
uniform vec3 uA, uB, uCa, uCb; uniform float uR; varying float vU;
vec3 bez(float t){ float s=1.0-t; return s*s*s*uA + 3.0*s*s*t*uCa + 3.0*s*t*t*uCb + t*t*t*uB; }
vec3 dbez(float t){ float s=1.0-t; return 3.0*s*s*(uCa-uA) + 6.0*s*t*(uCb-uCa) + 3.0*t*t*(uB-uCb); }
void main(){
  float t = position.x, ang = position.y; vec3 p = bez(t); vec3 T = normalize(dbez(t) + vec3(1e-5));
  vec3 ref = abs(T.z) < 0.9 ? vec3(0.0,0.0,1.0) : vec3(0.0,1.0,0.0);
  vec3 N = normalize(cross(T, ref)); vec3 B = cross(T, N);
  p += (cos(ang)*N + sin(ang)*B) * uR; vU = t;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const pipeFS = `
uniform vec3 uColor; uniform float uSignal, uHead, uBead, uFlow, uTime, uLen, uCut, uDim; varying float vU;
void main(){
  float d = vU - uHead;
  float head = uBead * exp(-(d*d) / 0.0035);
  float tail = uBead * 0.45 * smoothstep(-0.30, 0.0, d) * step(d, 0.0);
  float dash = 0.5 + 0.5 * sin((vU * uLen - uTime * 2.2) * 5.2);
  float stream = uFlow * uSignal * (0.35 + 0.65 * dash);
  float lit = clamp(head + tail + stream, 0.0, 1.0);
  vec3 idle = mix(vec3(0.20, 0.24, 0.36), uColor, 0.30);
  vec3 c = mix(idle, uColor * 1.15, lit);
  float a = mix(0.55, 1.0, lit) * uDim;
  if (uCut > 0.5) { a *= step(0.5, fract(vU * uLen * 1.4)) * 0.6; c = vec3(0.25, 0.28, 0.38); }
  gl_FragColor = vec4(c, a);
}`;
const coneGeo = new THREE.ConeGeometry(1, 2.4, 20); coneGeo.rotateX(Math.PI / 2); coneGeo.translate(0, 0, -1.2);   // tip at origin, pointing +z
const ballGeo = new THREE.SphereGeometry(1, 20, 14);
const V1 = new THREE.Vector3(), V2 = new THREE.Vector3();
export class Pipe {
  // kind: 'exc' (arrowhead), 'inh' (round end), 'plain' (no end marker)
  constructor(parent, { kind = 'exc', color = C.lexical, radius = 0.045, info = null } = {}) {
    this.kind = kind; this.color = col(color); this.radius = radius; this.info = info;
    this.A = new THREE.Vector3(); this.B = new THREE.Vector3(); this.Ca = new THREE.Vector3(); this.Cb = new THREE.Vector3();
    this.mat = new THREE.ShaderMaterial({ vertexShader: pipeVS, fragmentShader: pipeFS, transparent: true, depthWrite: false,
      uniforms: { uA: { value: this.A }, uB: { value: this.B }, uCa: { value: this.Ca }, uCb: { value: this.Cb }, uR: { value: radius }, uColor: { value: this.color.clone() },
        uSignal: { value: 0 }, uHead: { value: -1 }, uBead: { value: 0 }, uFlow: { value: 0 }, uTime: { value: 0 }, uLen: { value: 4 }, uCut: { value: 0 }, uDim: { value: 1 } } });
    this.tube = new THREE.Mesh(pipeGeo, this.mat); this.tube.frustumCulled = false; this.tube.renderOrder = 4; this.tube.userData.pipe = this;
    this.end = kind === 'plain' ? null : new THREE.Mesh(kind === 'exc' ? coneGeo : ballGeo, new THREE.MeshBasicMaterial({ color: this.color.clone() }));
    this.bead = new THREE.Mesh(ballGeo, new THREE.MeshBasicMaterial({ color: this.color.clone().lerp(new THREE.Color('#ffffff'), 0.35), transparent: true }));
    this.bead.renderOrder = 6; this.bead.visible = false;
    parent.add(this.tube, this.bead); if (this.end) { this.end.renderOrder = 6; parent.add(this.end); }
    this.vis = 0;
  }
  // a → b with tangent handles ta (leaving a) and tb (arriving at b, pointing back out of b)
  setEnds(a, b, ta, tb) {
    this.A.copy(a); this.B.copy(b); this.Ca.copy(a).add(ta); this.Cb.copy(b).add(tb);
    this.mat.uniforms.uLen.value = Math.max(1.5, a.distanceTo(b));
    if (this.end) {
      const s = this.radius * (this.kind === 'exc' ? 2.6 : 2.3);
      this.end.scale.setScalar(s); this.end.position.copy(b);
      if (this.kind === 'exc') { V1.copy(b).sub(this.Cb).normalize(); this.end.lookAt(V2.copy(b).add(V1)); }
    }
    return this;
  }
  point(t, out) {
    const s = 1 - t;
    return out.set(0, 0, 0).addScaledVector(this.A, s * s * s).addScaledVector(this.Ca, 3 * s * s * t).addScaledVector(this.Cb, 3 * s * t * t).addScaledVector(this.B, t * t * t);
  }
  // signal 0..1 (already scaled for display); head = position of this cycle's pulse; beadMix/flowMix cross-fade discrete ↔ stream
  update(signal, head, beadMix, flowMix, time, { cut = false, dim = 1 } = {}) {
    const u = this.mat.uniforms;
    u.uSignal.value = signal; u.uHead.value = head; u.uBead.value = signal > 0 ? beadMix * (0.45 + 0.55 * signal) : 0; u.uFlow.value = flowMix; u.uTime.value = time; u.uCut.value = cut ? 1 : 0; u.uDim.value = dim;
    const show = signal > 0 && beadMix > 0.02 && head >= 0 && head <= 1 && !cut;
    this.bead.visible = show;
    if (show) { this.point(head, this.bead.position); this.bead.scale.setScalar(this.radius * (1.6 + 2.6 * signal)); this.bead.material.opacity = Math.min(1, beadMix * 1.2); }
    if (this.end) this.end.material.color.copy(this.color).multiplyScalar(cut ? 0.25 : 0.45 + 0.55 * signal * (dim));
    this.vis = signal;
  }
  setVisible(v) { this.tube.visible = v; if (this.end) this.end.visible = v; if (!v) this.bead.visible = false; }
}

// critically damped smoothing helper: move x toward target with time constant tau
export const damp = (x, target, dt, tau = 0.12) => x + (target - x) * (1 - Math.exp(-dt / tau));
