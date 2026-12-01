// DRC Reading Lab — 3D, cycle-by-cycle view of the DRC model (Coltheart et al., 2001).
// Every animated value is read from the engine's recorded state (src/drc.js); nothing is faked.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { DRC_DATA } from './data.js';
import { DRCModel, TABLE1, RULE_CATEGORIES, NPOS, NLET, NFEAT } from './drc.js';

// ------------------------------------------------------------------------------------------
// Constants

const COL = {
  visual: new THREE.Color('#7fe7ff'), lexical: new THREE.Color('#ffb547'), inhib: new THREE.Color('#7a86ff'),
  gpc: new THREE.Color('#ff4f9a'), ext: new THREE.Color('#42f5c8'), ok: new THREE.Color('#7dffa8'),
  dim: new THREE.Color('#2a3352'), dimmer: new THREE.Color('#1a2038'), white: new THREE.Color('#ffffff'),
};
const RULE_COL = { multi: '#ffd166', cs: '#f78c6b', two: '#ff8fab', mphon: '#c77dff', sing: '#ff4f9a', out: '#9bf6ff', body: '#42f5c8' };

// The authors' phoneme codes → IPA (Australian/British English set used by the DRC language files)
const IPA = {
  '1': 'eɪ', '2': 'aɪ', '3': 'ɜː', '4': 'ɔɪ', '5': 'əʊ', '6': 'aʊ', '7': 'ɪə', '8': 'eə', '9': 'ɔː', '#': 'ɑː', '{': 'æ',
  'D': 'ð', 'E': 'e', 'I': 'ɪ', 'J': 'tʃ', 'N': 'ŋ', 'Q': 'ɒ', 'S': 'ʃ', 'T': 'θ', 'U': 'ʊ', 'V': 'ʌ', 'Z': 'ʒ', 'W': 'juː',
  '_': 'dʒ', 'i': 'iː', 'u': 'uː', 'j': 'j', 'x': 'x',
};
const ipa = s => IPA[s] ?? s;
const ipaStr = str => [...str].map(ipa).join('');

// 14-segment letter font: feature index → stroke (checked against every letter in the language file)
const G = { TL: [-.4, .6], TR: [.4, .6], ML: [-.4, 0], MR: [.4, 0], BL: [-.4, -.6], BR: [.4, -.6], C: [0, 0], TC: [0, .6], BC: [0, -.6] };
const SEGMENTS = [['TL', 'ML'], ['TL', 'TR'], ['TR', 'MR'], ['MR', 'BR'], ['BL', 'BR'], ['ML', 'BL'], ['TL', 'C'], ['TC', 'C'], ['TR', 'C'], ['C', 'MR'], ['C', 'BR'], ['C', 'BC'], ['C', 'BL'], ['ML', 'C']];
const SEG_NAMES = ['upper-left vertical', 'top bar', 'upper-right vertical', 'lower-right vertical', 'bottom bar', 'lower-left vertical', 'upper-left diagonal', 'upper centre stroke', 'upper-right diagonal', 'right half of middle bar', 'lower-right diagonal', 'lower centre stroke', 'lower-left diagonal', 'left half of middle bar'];

const EXAMPLES = [
  ['pint', 'irregular'], ['mint', 'regular'], ['chef', 'irregular, pos. 1'], ['yacht', 'irregular'],
  ['starn', 'nonword'], ['brane', 'pseudohomophone'], ['slint', 'nonword'], ['strap', 'Fig. 9'],
];

// Layout (world units). Mirrors Fig. 7: print at the top, lexical route on the left, GPC route on the right.
const L = {
  feat: { y: 12.6, z: 0, dx: 1.55 },
  let: { y: 8.4, z: 0, dx: 1.62, r: 0.62, h: 1.6 },
  orth: { c: new THREE.Vector3(-10.6, 3.6, -1.5), R: 3.3, h: 2.6 },
  phon: { c: new THREE.Vector3(-10.6, -3.6, -1.5), R: 3.3, h: 2.6 },
  sem: new THREE.Vector3(-17.2, 0, -2.5),
  gpc: { c: new THREE.Vector3(10.4, 0.2, -1.2), w: 7.4, h: 5.2 },
  phm: { y: -8.2, z: 0, dx: 1.78, r: 0.74, h: 2.3 },
  out: new THREE.Vector3(0, -12.2, 0),
};
const posX = (p, dx) => (p - (NPOS - 1) / 2) * dx;

// ------------------------------------------------------------------------------------------
// Model

const model = new DRCModel(DRC_DATA);
const NPH = model.NPH, BLANK_PH = model.BLANK_PH;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const letterSym = l => (l === 26 ? '␣' : LETTERS[l]);
const phonSym = i => (i === BLANK_PH ? '␣' : ipa(model.phonemes[i]));

const state = {
  word: '', sim: null, frames: [], N: 0, t: 0, playing: false, duration: 10,
  opts: { lexicalRoute: true, gpcRoute: true, rules: Object.fromEntries(RULE_CATEGORIES.map(c => [c.id, c.default])), params: { criterion: 0.43 } },
  events: [], cls: null, hover: null,
};

// ------------------------------------------------------------------------------------------
// Renderer, scene, camera

const host = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x070a14, 1);
host.appendChild(renderer.domElement);
const labelRenderer = new CSS2DRenderer({ element: document.getElementById('labels') });

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x070a14, 40, 80);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
camera.position.set(2.5, 3.5, 36);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(-0.5, 0.2, 0);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.minDistance = 8; controls.maxDistance = 70;

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.7, 0.5, 0.32);
composer.addPass(bloom);
composer.addPass(new OutputPass());

scene.add(new THREE.AmbientLight(0x8090c0, 0.7));
const key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.set(5, 20, 15); scene.add(key);

// faint starfield / grid for depth
{
  const g = new THREE.BufferGeometry(); const n = 900; const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = (Math.random() - .5) * 120; a[i * 3 + 1] = (Math.random() - .5) * 70; a[i * 3 + 2] = -20 - Math.random() * 40; }
  g.setAttribute('position', new THREE.BufferAttribute(a, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x3b4670, size: 0.08, transparent: true, opacity: 0.6 })));
}

const hitTargets = [];          // meshes that answer hover
const moduleInfo = {};          // module id → { title, role, src }

function moduleLabel(text, pos, cls = 'mod') {
  const d = document.createElement('div'); d.className = cls; d.textContent = text;
  const o = new CSS2DObject(d); o.position.copy(pos); scene.add(o); return o;
}
function hitBox(id, center, size) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }));
  m.position.copy(center); m.userData = { module: id }; scene.add(m); hitTargets.push(m); return m;
}

// text textures (cached per glyph)
const texCache = new Map();
function glyphTexture(text, { color = '#e8ecf8', font = '600 88px "JetBrains Mono", monospace' } = {}) {
  const k = text + color + font; if (texCache.has(k)) return texCache.get(k);
  const c = document.createElement('canvas'); c.width = 128; c.height = 128; const x = c.getContext('2d');
  x.fillStyle = color; x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 64, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; texCache.set(k, t); return t;
}
function glyphSprite(text, size, opts) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glyphTexture(text, opts), transparent: true, depthWrite: false }));
  s.scale.set(size, size, 1); return s;
}

// ------------------------------------------------------------------------------------------
// Flow tubes: one shared geometry, bent on the GPU along a quadratic Bézier. Stripes move in the
// direction activation travels; brightness tracks the size of the signal on that connection.

const FLOW_SEG = 32, FLOW_RAD = 6;
const flowGeo = (() => {
  const pos = [], idx = [];
  for (let i = 0; i <= FLOW_SEG; i++) for (let j = 0; j <= FLOW_RAD; j++) pos.push(i / FLOW_SEG, (j / FLOW_RAD) * Math.PI * 2, 0);
  for (let i = 0; i < FLOW_SEG; i++) for (let j = 0; j < FLOW_RAD; j++) {
    const a = i * (FLOW_RAD + 1) + j, b = a + FLOW_RAD + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
})();
const flowVS = `
uniform vec3 uA; uniform vec3 uB; uniform vec3 uC; uniform float uR; varying float vT;
vec3 bez(float t){ float s=1.0-t; return s*s*uA + 2.0*s*t*uC + t*t*uB; }
vec3 dbez(float t){ return 2.0*(1.0-t)*(uC-uA) + 2.0*t*(uB-uC); }
void main(){
  float t = position.x; float ang = position.y;
  vec3 p = bez(t); vec3 T = normalize(dbez(t) + vec3(1e-5));
  vec3 ref = abs(T.y) < 0.95 ? vec3(0.0,1.0,0.0) : vec3(1.0,0.0,0.0);
  vec3 N = normalize(cross(T, ref)); vec3 B = cross(T, N);
  p += (cos(ang)*N + sin(ang)*B) * uR;
  vT = t; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const flowFS = `
uniform vec3 uColor; uniform float uI; uniform float uTime; uniform float uDir; uniform float uLen; uniform float uDash; varying float vT;
void main(){
  float ph = fract(vT * uLen * 1.6 - uTime * 1.3 * uDir);
  float stripe = mix(1.0, smoothstep(0.0, 0.25, ph) * (1.0 - smoothstep(0.45, 0.75, ph)), uDash);
  float ends = smoothstep(0.0, 0.06, vT) * smoothstep(1.0, 0.94, vT);
  float a = uI * (0.22 + 0.78 * stripe) * ends;
  gl_FragColor = vec4(uColor * (0.6 + 0.9 * uI), a);
}`;
const flowPool = [];
function getFlow(i) {
  if (!flowPool[i]) {
    const m = new THREE.Mesh(flowGeo, new THREE.ShaderMaterial({
      vertexShader: flowVS, fragmentShader: flowFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uA: { value: new THREE.Vector3() }, uB: { value: new THREE.Vector3() }, uC: { value: new THREE.Vector3() }, uR: { value: 0.02 }, uColor: { value: new THREE.Color() }, uI: { value: 0 }, uTime: { value: 0 }, uDir: { value: 1 }, uLen: { value: 4 }, uDash: { value: 1 } },
    }));
    m.frustumCulled = false; m.renderOrder = 2; scene.add(m); flowPool[i] = m;
  }
  return flowPool[i];
}
const tmpC = new THREE.Vector3();
function setFlow(i, a, b, color, intensity, { bend = 0.25, lift = null, r = 0.018, dir = 1, dash = 1 } = {}) {
  const m = getFlow(i), u = m.material.uniforms;
  u.uA.value.copy(a); u.uB.value.copy(b);
  tmpC.addVectors(a, b).multiplyScalar(0.5);
  if (lift) tmpC.add(lift); else tmpC.z += a.distanceTo(b) * bend;
  u.uC.value.copy(tmpC); u.uColor.value.copy(color); u.uI.value = Math.min(1, intensity);
  u.uR.value = r * (0.6 + 1.4 * Math.min(1, intensity)); u.uDir.value = dir; u.uLen.value = Math.max(2, a.distanceTo(b)); u.uDash.value = dash;
  m.visible = intensity > 0.01;
}

// ------------------------------------------------------------------------------------------
// 1. Visual feature units: 8 positions × (14 feature-present + 14 feature-absent) units

const feat = { present: [], absent: [] };
{
  const segGeo = new THREE.BoxGeometry(1, 0.075, 0.075);
  for (let p = 0; p < NPOS; p++) {
    const x0 = posX(p, L.feat.dx);
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.7), new THREE.MeshBasicMaterial({ color: 0x0f1530, transparent: true, opacity: 0.6 }));
    plate.position.set(x0, L.feat.y, L.feat.z - 0.08); scene.add(plate);
    feat.present.push([]); feat.absent.push([]);
    SEGMENTS.forEach(([a, b], f) => {
      const A = G[a], B = G[b];
      const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
      for (const kind of ['present', 'absent']) {
        const m = new THREE.Mesh(segGeo, new THREE.MeshBasicMaterial({ color: kind === 'present' ? COL.visual : COL.inhib, transparent: true, opacity: 0.1 }));
        m.scale.set(len, kind === 'present' ? 1 : 0.45, kind === 'present' ? 1 : 0.45);
        m.position.set(x0 + (A[0] + B[0]) / 2, L.feat.y + (A[1] + B[1]) / 2, L.feat.z + (kind === 'present' ? 0.05 : -0.03));
        m.rotation.z = Math.atan2(B[1] - A[1], B[0] - A[0]);
        m.userData = { kind: 'feature', p, f, present: kind === 'present' };
        scene.add(m); feat[kind][p].push(m); if (kind === 'present') hitTargets.push(m);
      }
    });
  }
  moduleLabel('Visual feature units', new THREE.Vector3(posX(0, L.feat.dx) - 1.6, L.feat.y + 1.25, 0));
  moduleLabel('print', new THREE.Vector3(0, L.feat.y + 1.9, 0), 'mod ghost');
  hitBox('features', new THREE.Vector3(0, L.feat.y, 0), new THREE.Vector3(NPOS * L.feat.dx + 0.6, 1.9, 1));
}

// ------------------------------------------------------------------------------------------
// 2 & 6. Position-specific unit rings (letters: 27 per position; phonemes: 45 per position)

function buildRings({ y, z, dx, r, n, colorBase, sym, kind, labelSize }) {
  const geo = new THREE.BoxGeometry(0.075, 1, 0.075);
  geo.translate(0, 0.5, 0);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.1, emissive: 0xffffff, emissiveIntensity: 0.0 });
  const mesh = new THREE.InstancedMesh(geo, mat, NPOS * n);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.userData = { kind, n };
  const base = [], sprites = [];
  const m4 = new THREE.Matrix4();
  for (let p = 0; p < NPOS; p++) {
    const cx = posX(p, dx);
    const disc = new THREE.Mesh(new THREE.RingGeometry(r * 0.25, r + 0.12, 48), new THREE.MeshBasicMaterial({ color: 0x141b36, transparent: true, opacity: 0.75, side: THREE.DoubleSide }));
    disc.rotation.x = -Math.PI / 2; disc.position.set(cx, y - 0.01, z); scene.add(disc);
    for (let i = 0; i < n; i++) {
      const th = (i / n) * Math.PI * 2 + Math.PI / 2;
      const v = new THREE.Vector3(cx + Math.cos(th) * r, y, z + Math.sin(th) * r);
      base.push(v);
      m4.makeScale(1, 0.02, 1).setPosition(v); mesh.setMatrixAt(p * n + i, m4);
      mesh.setColorAt(p * n + i, colorBase);
      const s = glyphSprite(sym(i), labelSize, { color: '#cfd6ee' });
      const lv = new THREE.Vector3(cx + Math.cos(th) * (r + 0.22), y + 0.05, z + Math.sin(th) * (r + 0.22));
      s.position.copy(lv); s.material.opacity = 0.25; scene.add(s); sprites.push(s);
    }
  }
  scene.add(mesh); hitTargets.push(mesh);
  return { mesh, base, sprites, n };
}
const letRings = buildRings({ ...L.let, n: NLET, colorBase: COL.dim, sym: letterSym, kind: 'letter', labelSize: 0.2 });
const phmRings = buildRings({ ...L.phm, n: NPH, colorBase: COL.dim, sym: phonSym, kind: 'phoneme', labelSize: 0.19 });
moduleLabel('Letter units', new THREE.Vector3(posX(0, L.let.dx) - 1.7, L.let.y + 0.5, 0));
moduleLabel('Phoneme system', new THREE.Vector3(posX(0, L.phm.dx) - 1.9, L.phm.y + 0.6, 0));
hitBox('letters', new THREE.Vector3(0, L.let.y + 0.7, 0), new THREE.Vector3(NPOS * L.let.dx + 0.6, 1.8, 2));
hitBox('phonemes', new THREE.Vector3(0, L.phm.y + 0.9, 0), new THREE.Vector3(NPOS * L.phm.dx + 0.6, 2.2, 2.2));

// criterion discs on each phoneme position
const critDiscs = [];
for (let p = 0; p < NPOS; p++) {
  const d = new THREE.Mesh(new THREE.RingGeometry(0.2, L.phm.r + 0.2, 48), new THREE.MeshBasicMaterial({ color: COL.ok, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false }));
  d.rotation.x = -Math.PI / 2; d.position.set(posX(p, L.phm.dx), L.phm.y + 0.43 * L.phm.h, L.phm.z); scene.add(d); critDiscs.push(d);
}

// ------------------------------------------------------------------------------------------
// 3 & 4. Lexicons as phyllotaxis discs (words sorted alphabetically, so neighbours sit close)

function buildLexicon({ c, R, h }, words, kind, title) {
  const N = words.length;
  const order = words.map((w, i) => [w, i]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const place = new Float32Array(N * 3);
  order.forEach(([, i], k) => {
    const rr = R * Math.sqrt((k + 0.5) / N), th = k * 2.399963;
    place[i * 3] = c.x + rr * Math.cos(th); place[i * 3 + 1] = c.y; place[i * 3 + 2] = c.z + rr * Math.sin(th);
  });
  const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), N);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const col = new THREE.Color();
  for (let i = 0; i < N; i++) { mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0.03, 0.03, 0.03).setPosition(place[i * 3], place[i * 3 + 1], place[i * 3 + 2])); mesh.setColorAt(i, col.copy(COL.dim)); }
  mesh.userData = { kind }; scene.add(mesh); hitTargets.push(mesh);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(R + 0.35, 64), new THREE.MeshBasicMaterial({ color: 0x111834, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
  disc.rotation.x = -Math.PI / 2; disc.position.set(c.x, c.y - 0.02, c.z); scene.add(disc);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R + 0.35, 0.02, 8, 96), new THREE.MeshBasicMaterial({ color: COL.lexical, transparent: true, opacity: 0.15 }));
  rim.rotation.x = Math.PI / 2; rim.position.copy(c); scene.add(rim);
  moduleLabel(title, new THREE.Vector3(c.x, c.y + h + 0.6, c.z));
  hitBox(kind === 'orth' ? 'orth' : 'phon', new THREE.Vector3(c.x, c.y + 0.8, c.z), new THREE.Vector3(2 * R + 0.8, 2, 2 * R + 0.8));
  // floating labels for the most active words
  const labels = [];
  for (let i = 0; i < 6; i++) { const d = document.createElement('div'); d.className = 'lbl'; const o = new CSS2DObject(d); o.visible = false; scene.add(o); labels.push(o); }
  return { mesh, place, N, labels, rim, c, h };
}
const orthLex = buildLexicon(L.orth, model.orthWords, 'orth', 'Orthographic input lexicon');
const phonLex = buildLexicon(L.phon, model.phonForms.map(f => '/' + ipaStr(f) + '/'), 'phon', 'Phonological output lexicon');

// semantic system: part of the theory, not implemented in 2001
{
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1.6, 1), new THREE.MeshBasicMaterial({ color: 0x5a6488, wireframe: true, transparent: true, opacity: 0.22 }));
  m.position.copy(L.sem); scene.add(m);
  moduleLabel('Semantic system', new THREE.Vector3(L.sem.x, L.sem.y + 2.3, L.sem.z), 'mod ghost');
  moduleLabel('not implemented (2001)', new THREE.Vector3(L.sem.x, L.sem.y - 2.2, L.sem.z), 'mod ghost');
  hitBox('semantic', L.sem, new THREE.Vector3(3.4, 3.4, 3.4));
  for (const tgt of [L.orth.c, L.phon.c]) {   // dashed, permanently idle links
    const pts = [L.sem.clone(), tgt.clone()];
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const ln = new THREE.Line(g, new THREE.LineDashedMaterial({ color: 0x4a5378, dashSize: 0.25, gapSize: 0.25, transparent: true, opacity: 0.5 }));
    ln.computeLineDistances(); scene.add(ln);
  }
}

// ------------------------------------------------------------------------------------------
// 5. GPC rule system: an instrument screen drawn on a canvas, placed in the scene

const gpcCanvas = document.createElement('canvas'); gpcCanvas.width = 1180; gpcCanvas.height = 830;
const gctx = gpcCanvas.getContext('2d');
const gpcTex = new THREE.CanvasTexture(gpcCanvas); gpcTex.colorSpace = THREE.SRGBColorSpace; gpcTex.anisotropy = 4;
const gpcPlane = new THREE.Mesh(new THREE.PlaneGeometry(L.gpc.w, L.gpc.w * 830 / 1180), new THREE.MeshBasicMaterial({ map: gpcTex, transparent: true }));
gpcPlane.position.copy(L.gpc.c); gpcPlane.rotation.y = -0.18; scene.add(gpcPlane);
gpcPlane.userData = { module: 'gpc' }; hitTargets.push(gpcPlane);
moduleLabel('Grapheme–phoneme rule system', new THREE.Vector3(L.gpc.c.x, L.gpc.c.y + 3.0, L.gpc.c.z));
// geometry of the screen's letter cells and output slots, in canvas pixels (used for flow anchors)
const GP = { cellX: i => 90 + i * 128, cellW: 112, letY: 190, slotY: 600 };
function gpcPoint(px, py) {
  const v = new THREE.Vector3((px / 1180 - 0.5) * L.gpc.w, (0.5 - py / 830) * L.gpc.w * 830 / 1180, 0.02);
  return v.applyMatrix4(gpcPlane.matrixWorld);
}
// body–rime indicator orb (3D twin of the panel switch)
const bodyOrb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 16), new THREE.MeshBasicMaterial({ color: 0x2b3350 }));
const bodyHalo = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.025, 8, 48), new THREE.MeshBasicMaterial({ color: COL.ext, transparent: true, opacity: 0 }));
bodyOrb.position.set(L.gpc.c.x + L.gpc.w / 2 + 0.2, L.gpc.c.y + 2.25, L.gpc.c.z - 0.6); bodyHalo.position.copy(bodyOrb.position);
bodyOrb.userData = { module: 'body' }; hitTargets.push(bodyOrb);
scene.add(bodyOrb, bodyHalo);

function rr(x, y, w, h, r) { gctx.beginPath(); gctx.roundRect(x, y, w, h, r); }
function drawGPC(frame, tCont) {
  const c = gctx, W = 1180, H = 830;
  c.clearRect(0, 0, W, H);
  rr(4, 4, W - 8, H - 8, 28); c.fillStyle = 'rgba(16,12,30,0.92)'; c.fill();
  c.lineWidth = 2; c.strokeStyle = 'rgba(255,79,154,0.45)'; c.stroke();
  c.fillStyle = '#ff4f9a'; c.font = '600 30px "Space Grotesk", sans-serif'; c.textBaseline = 'alphabetic';
  c.fillText('NONLEXICAL ROUTE · serial, left to right', 40, 64);
  const P = TABLE1, gs = frame && frame.gpc, opts = state.opts;
  c.font = '400 24px "JetBrains Mono", monospace'; c.fillStyle = '#b9a8c9';
  let status;
  if (!opts.gpcRoute) status = 'route switched off (GPC excitation = 0)';
  else if (!gs) status = `idle · first letter at cycle ${P.gpcOnset}  (${Math.max(0, P.gpcOnset - Math.floor(tCont))} to go)`;
  else if (gs.terminator) status = `whole string translated · end of word reached`;
  else status = `letter ${gs.letters.length} available · next in ${P.gpcInterval - ((Math.floor(tCont) - P.gpcOnset) % P.gpcInterval)} cycles`;
  c.fillText(status, 40, 104);

  // letter window
  c.font = '500 20px "Noto Sans", sans-serif'; c.fillStyle = '#8d97b5'; c.fillText('LETTERS AVAILABLE TO THE ROUTE', 90, 160);
  const str = state.word;
  const avail = gs ? gs.letters.length + (gs.terminator ? 1 : 0) : 0;
  for (let i = 0; i < NPOS; i++) {
    const x = GP.cellX(i), y = GP.letY, on = i < avail;
    rr(x, y, GP.cellW, 112, 16);
    c.fillStyle = on ? 'rgba(127,231,255,0.14)' : 'rgba(255,255,255,0.03)'; c.fill();
    c.strokeStyle = on ? 'rgba(127,231,255,0.7)' : 'rgba(255,255,255,0.08)'; c.lineWidth = 2; c.stroke();
    let ch = i < str.length ? str[i] : (i === str.length ? 'end' : '');
    if (on && gs && i === gs.letters.length && gs.terminator) ch = 'end';
    c.fillStyle = on ? '#e8ecf8' : 'rgba(232,236,248,0.18)';
    c.font = ch === 'end' ? '600 28px "JetBrains Mono", monospace' : '600 62px "JetBrains Mono", monospace';
    c.textAlign = 'center'; c.fillText(ch, x + GP.cellW / 2, y + (ch === 'end' ? 66 : 78)); c.textAlign = 'left';
  }
  // scan head + 17-cycle clock on the next cell
  if (opts.gpcRoute && Math.floor(tCont) >= 1) {
    const started = tCont >= P.gpcOnset;
    const nextIdx = started ? Math.min(avail, NPOS - 1) : 0;
    const frac = started ? ((tCont - P.gpcOnset) % P.gpcInterval) / P.gpcInterval : tCont / P.gpcOnset;
    if (!(gs && gs.terminator)) {
      const x = GP.cellX(nextIdx) + GP.cellW / 2, y = GP.letY + 56;
      c.beginPath(); c.arc(x, y, 70, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
      c.strokeStyle = '#ff4f9a'; c.lineWidth = 6; c.lineCap = 'round'; c.stroke(); c.lineCap = 'butt';
    }
  }

  // parse: graphemes and the rules that matched them
  c.font = '500 20px "Noto Sans", sans-serif'; c.fillStyle = '#8d97b5'; c.fillText('GRAPHEMES PARSED · rule that fired', 90, 350);
  if (gs) {
    gs.graphemes.forEach((g, gi) => {
      const rule = g.rule != null ? model.rules[g.rule] : null;
      const cat = rule ? rule.type : null, colr = cat ? RULE_COL[cat] : '#5d6480';
      const xs = g.lit.map(p => GP.cellX(p)), x0 = Math.min(...xs), x1 = Math.max(...xs) + GP.cellW;
      rr(x0 + 4, 370, x1 - x0 - 8, 64, 14); c.fillStyle = colr + '33'; c.fill(); c.strokeStyle = colr; c.lineWidth = 2.5; c.stroke();
      g.lit.forEach(p => { c.fillStyle = colr; c.fillRect(GP.cellX(p) + 20, 372, GP.cellW - 40, 4); });
      for (const p of g.ctx || []) { if (p < NPOS) { c.setLineDash([6, 6]); rr(GP.cellX(p) + 10, 374, GP.cellW - 20, 56, 12); c.strokeStyle = colr + 'aa'; c.stroke(); c.setLineDash([]); } }
      c.fillStyle = '#e8ecf8'; c.font = '600 26px "JetBrains Mono", monospace'; c.textAlign = 'center';
      c.fillText(g.out ? '/' + ipaStr(g.out) + '/' : '∅', (x0 + x1) / 2, 412); c.textAlign = 'left';
      // rule text line
      if (gi < 5) {
        c.font = '400 21px "JetBrains Mono", monospace'; c.fillStyle = colr;
        const label = rule ? `${catName(cat)} · ${posName(rule.pos)} · ${rule.g} → ${rule.out === '*' ? 'silent' : '/' + ipaStr(rule.out) + '/'}` : 'no rule matched (category off)';
        c.fillText(label, 90, 474 + gi * 28);
      }
    });
    const outFx = gs.slots.filter(s => s.outRule != null);
    if (outFx.length) { c.fillStyle = RULE_COL.out; c.font = '400 21px "JetBrains Mono", monospace'; c.fillText(`output rule: /${ipa(outFx[0].fromSym)}/ → /${ipa(outFx[0].sym)}/  (${model.rules[outFx[0].outRule].g})`, 600, 474); }
  }

  // phoneme slots
  c.font = '500 20px "Noto Sans", sans-serif'; c.fillStyle = '#8d97b5'; c.fillText('PHONEMES SENT TO THE PHONEME SYSTEM · .055 × mean letter activation', 90, GP.slotY - 16);
  for (let i = 0; i < NPOS; i++) {
    const s = gs && gs.slots[i];
    const x = GP.cellX(i), y = GP.slotY;
    const amt = s && opts.gpcRoute ? Math.min(1, s.act) : 0;
    rr(x, y, GP.cellW, 100, 16); c.fillStyle = `rgba(255,79,154,${0.05 + amt * 0.35})`; c.fill();
    c.strokeStyle = s ? 'rgba(255,79,154,0.8)' : 'rgba(255,255,255,0.08)'; c.lineWidth = 2; c.stroke();
    if (s) {
      c.fillStyle = '#ffe3ef'; c.font = '600 40px "Noto Sans", sans-serif'; c.textAlign = 'center';
      c.fillText(s.blank ? '␣' : ipa(s.sym), x + GP.cellW / 2, y + 58);
      c.font = '400 18px "JetBrains Mono", monospace'; c.fillStyle = '#ffb3cf';
      c.fillText((P.gpcExc * s.act).toFixed(3), x + GP.cellW / 2, y + 88); c.textAlign = 'left';
    }
  }
  // rule-set strip
  let x = 40; const y = 760; c.font = '600 18px "JetBrains Mono", monospace';
  for (const cat of RULE_CATEGORIES) {
    const on = opts.rules[cat.id], label = cat.id === 'body' ? (on ? 'BODY–RIME ON · DRC 1.2' : 'BODY–RIME OFF') : catName(cat.id);
    const w = c.measureText(label).width + 30;
    rr(x, y - 26, w, 40, 20); c.fillStyle = on ? RULE_COL[cat.id] + (cat.id === 'body' ? '55' : '2a') : 'rgba(255,255,255,0.03)'; c.fill();
    c.strokeStyle = on ? RULE_COL[cat.id] : 'rgba(255,255,255,0.12)'; c.lineWidth = cat.id === 'body' && on ? 3 : 1.5; c.stroke();
    c.fillStyle = on ? '#f4f6ff' : '#5d6480'; c.fillText(label, x + 15, y + 1); x += w + 10;
  }
  gpcTex.needsUpdate = true;
}
function catName(id) { return { multi: 'multi-letter', cs: 'context', two: 'two-letter', mphon: 'x→ks', sing: 'single', out: 'output', body: 'body–rime' }[id] || id; }
function posName(p) { return { A: 'any position', b: 'initial', m: 'medial', e: 'final' }[p] || p; }

// ------------------------------------------------------------------------------------------
// 7. Output (response buffer → speech)

const outDiv = document.createElement('div'); outDiv.className = 'outlbl';
const outObj = new CSS2DObject(outDiv); outObj.position.copy(L.out); scene.add(outObj);
hitBox('output', L.out, new THREE.Vector3(10, 1.6, 1));
moduleLabel('speech', new THREE.Vector3(L.out.x, L.out.y - 1.3, 0), 'mod ghost');

// ------------------------------------------------------------------------------------------
// Module descriptions (hover text) — from the paper

Object.assign(moduleInfo, {
  features: { title: 'Visual feature units', src: 'pp. 213–215',
    role: 'Eight position-specific sets of 14 feature-present and 14 feature-absent units (complement coding). The input string is clamped here on cycle 1. Features only send activation forward: each excites the letters that have it (.005) and inhibits the letters that lack it (.15). An empty position has all its feature-absent units on, which drives the blank letter.' },
  letters: { title: 'Letter units', src: 'pp. 214–215',
    role: 'Eight sets of 27 units (26 letters + blank), shared by both routes. A letter in position N excites every orthographic unit whose word has that letter in position N (.07) and inhibits all others (.435). It also feeds the GPC route. Feedback from the orthographic lexicon (.30) sharpens the winning letters.' },
  orth: { title: 'Orthographic input lexicon', src: 'pp. 214–216, Eqs. 6–7',
    role: 'One unit per known spelling. Units are not position-specific and every unit inhibits every other (.06), so neighbours compete. Each word has a resting bias set by its log frequency, so common words rise faster. Excites its own phonological unit(s) (.20) and feeds letters back (.30).' },
  phon: { title: 'Phonological output lexicon', src: 'pp. 214–216',
    role: 'One unit per known pronunciation. Homophones (SO/SEW) share a unit; homographs (LEAD) get one per pronunciation. Excites its phonemes in every position (.14) with no inhibition; receives phoneme feedback (.04 excitation, .16 inhibition) and lateral inhibition (.07).' },
  gpc: { title: 'Grapheme–phoneme correspondence (GPC) rule system', src: 'pp. 216–217',
    role: 'The nonlexical route. It starts on cycle 10 with the first letter; every 17 cycles one more letter becomes available, strictly left to right. Rules are tried in order: multi-letter, context-sensitive, two-letter, x, single-letter; output rules then fix the phoneme string. Each phoneme gets .055 × the mean activation of the letters it came from, every cycle. Feed-forward only.' },
  phonemes: { title: 'Phoneme system', src: 'pp. 214–217',
    role: 'Eight sets of phoneme units plus a blank, with lateral inhibition inside each set (.15). Both routes feed the same units and their inputs add up, so the model is not a horse race. Bars are coloured by where the current input comes from: amber = lexical, rose = GPC.' },
  semantic: { title: 'Semantic system', src: 'p. 217',
    role: 'Part of the dual-route theory (the lexical semantic route), but not implemented in the 2001 model. Shown here so the full architecture of Fig. 7 is visible.' },
  output: { title: 'Naming (response)', src: 'pp. 217–218',
    role: 'After every cycle the phoneme sets are scanned left to right. The string is named when the first set whose strongest unit is the blank has it above the criterion (.43), and the strongest phoneme in every earlier set is also above .43. Latency = that cycle number. The scan adds no time.' },
  body: { title: 'Body–rime rules (extension)', src: 'DRC 1.2 ReadMe',
    role: 'Rules that translate a whole word body (vowel + coda) into its rime in one step. They are not part of the 2001 model, which used grapheme-level rules only; the toggle lets you compare. When on, they apply once the end of the word is known.' },
});

// ------------------------------------------------------------------------------------------
// Simulation + derived timelines

function simulate(word) {
  state.word = word;
  state.sim = model.simulate(word, { ...state.opts, params: { ...state.opts.params } });
  state.frames = state.sim.frames;
  state.N = state.frames.length;
  state.cls = model.classify(word);
  state.events = deriveEvents(state.sim);
  state.series = deriveSeries(state.sim);
  state.t = 0;
  renderStatic();
}

function argmax(arr, off, n) { let b = 0, v = -1; for (let i = 0; i < n; i++) if (arr[off + i] > v) { v = arr[off + i]; b = i; } return [b, v]; }

function deriveEvents(sim) {
  const ev = [], F = sim.frames, w = sim.input, crit = sim.options.params.criterion;
  const push = (t, kind, text) => ev.push({ t, kind, text });
  push(1, 'visual', `“${w}” is clamped onto the visual feature units.`);
  push(2, 'visual', 'Features reach the letter units; the correct letter in each position starts to win.');
  if (sim.options.lexicalRoute) push(3, 'lex', 'Letters reach the orthographic lexicon: words with matching letters get excitation, all others inhibition.');
  let lastO = -1, lastP = -1, nO = 0, nP = 0, lastGpc = null;
  const conflictSeen = new Set(), critSeen = new Set();
  const finalNaming = F.length ? model.checkNaming(F[F.length - 1].phonemes, 0) : { set: -1 };
  const lastSet = sim.result.named ? sim.result.pronunciation.length : Math.max(0, finalNaming.set);
  for (const f of F) {
    // lexicon leaders
    const [o, ov] = argmax(f.orth, 0, model.W);
    if (ov > 0.08 && o !== lastO && nO < 4) { push(f.t, 'lex', `Orthographic lexicon: ${model.orthWords[o].toUpperCase()} takes the lead (${ov.toFixed(2)}).`); lastO = o; nO++; }
    const [u, uv] = argmax(f.phon, 0, model.U);
    if (uv > 0.08 && u !== lastP && nP < 4) { push(f.t, 'lex', `Phonological lexicon: /${ipaStr(model.phonForms[u])}/ takes the lead (${uv.toFixed(2)}).`); lastP = u; nP++; }
    // GPC steps and re-parsing
    const g = f.gpc;
    if (g && (!lastGpc || g.letters.length !== lastGpc.letters.length || g.terminator !== lastGpc.terminator)) {
      const ph = g.slots.filter(s => !s.blank).map(s => ipa(s.sym)).join('');
      if (g.terminator) push(f.t, 'gpc', `GPC route reaches the end of the string: “${g.letters}” → /${ph}/ plus a word-final blank.`);
      else push(f.t, 'gpc', `GPC route gets letter ${g.letters.length}: “${g.letters}” → /${ph}/.`);
      if (lastGpc) {
        for (let i = 0; i < Math.min(g.slots.length, lastGpc.slots.length); i++) {
          const a = lastGpc.slots[i], b = g.slots[i];
          if (!a.blank && !b.blank && a.sym !== b.sym && i < lastGpc.slots.filter(s => !s.blank).length) {
            const rule = b.g >= 0 && g.graphemes[b.g].rule != null ? model.rules[g.graphemes[b.g].rule] : null;
            const isBody = rule && rule.type === 'body';
            push(f.t, isBody ? 'ext' : 'gpc', `Re-parse: position ${i + 1} changes /${ipa(a.sym)}/ → /${ipa(b.sym)}/${rule ? ` (${catName(rule.type)} rule ${rule.g})` : ''}. The earlier phoneme is already active and now competes.`);
            break;
          }
        }
      }
      lastGpc = g;
    }
    // conflicts between the routes
    for (let p = 0; p < NPOS; p++) {
      if (conflictSeen.has(p)) continue;
      const [lb, lv] = argmax(f.lexIn, p * NPH, NPH), [gb, gv] = argmax(f.gpcIn, p * NPH, NPH);
      if (lv > 0.002 && gv > 0.002 && lb !== gb) { conflictSeen.add(p); push(f.t, 'conflict', `Conflict in phoneme set ${p + 1}: lexical route says /${phonSym(lb)}/, GPC route says /${phonSym(gb)}/. They inhibit each other.`); }
    }
    // criterion crossings, only up to the set that ends the final pronunciation
    for (let p = 0; p <= lastSet; p++) {
      if (critSeen.has(p)) continue;
      const [b, v] = argmax(f.phonemes, p * NPH, NPH);
      if (v > crit) { critSeen.add(p); push(f.t, 'crit', `Phoneme set ${p + 1}: ${b === BLANK_PH ? 'the blank (end of word)' : '/' + phonSym(b) + '/'} passes the criterion (${crit}).`); }
    }
  }
  if (sim.result.named) push(sim.result.cycle, 'named', `Named /${ipaStr(sim.result.pronunciation)}/ after ${sim.result.cycle} cycles.`);
  else push(sim.result.cycle, 'named', `No response within ${sim.result.cycle} cycles.`);
  const order = { visual: 0, lex: 1, gpc: 2, ext: 2, conflict: 3, crit: 4, named: 5 };
  ev.sort((a, b) => a.t - b.t || order[a.kind] - order[b.kind]);
  return ev;
}

function deriveSeries(sim) {
  const F = sim.frames, last = F[F.length - 1];
  const series = [];
  if (!last) return series;
  const nm = model.checkNaming(last.phonemes, 0);
  for (let p = 0; p < NPOS; p++) {
    const [win] = argmax(last.phonemes, p * NPH, NPH);
    // strongest competitor over the whole run
    let comp = -1, cv = 0;
    for (let i = 0; i < NPH; i++) { if (i === win) continue; let m = 0; for (const f of F) m = Math.max(m, f.phonemes[p * NPH + i]); if (m > cv) { cv = m; comp = i; } }
    series.push({ p, win, comp: cv > 0.05 ? comp : -1 });
    if (win === BLANK_PH) break;
  }
  return series;
}

// ------------------------------------------------------------------------------------------
// Per-frame scene update (activations interpolated between cycles)

const M = new THREE.Matrix4(), V = new THREE.Vector3(), CC = new THREE.Color();
const zero = { letters: new Float32Array(NPOS * NLET), orth: new Float32Array(model.W), phon: new Float32Array(model.U), phonemes: new Float32Array(NPOS * NPH), lexIn: new Float32Array(NPOS * NPH), gpcIn: new Float32Array(NPOS * NPH), gpc: null, t: 0 };
const buf = { letters: new Float32Array(NPOS * NLET), orth: new Float32Array(model.W), phon: new Float32Array(model.U), phonemes: new Float32Array(NPOS * NPH), lexIn: new Float32Array(NPOS * NPH), gpcIn: new Float32Array(NPOS * NPH) };
function lerpInto(out, a, b, f) { for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * f; }
function frameAt(k) { return k <= 0 ? zero : state.frames[Math.min(k, state.N) - 1]; }

function updateScene(t, time) {
  const k = Math.floor(t), f = t - k;
  const A = frameAt(k), B = frameAt(Math.min(k + 1, state.N));
  for (const key of ['letters', 'orth', 'phon', 'phonemes', 'lexIn', 'gpcIn']) lerpInto(buf[key], A[key], B[key], f);
  const cyc = Math.max(0, Math.min(state.N, Math.round(t)));
  const cur = frameAt(cyc);

  // features: clamped on cycle 1
  const clamped = t >= 1;
  for (let p = 0; p < NPOS; p++) {
    const li = state.sim.inputLetters[p]; const fv = model.letterFeat[li];
    for (let s = 0; s < NFEAT; s++) {
      const has = fv[s] === 1;
      feat.present[p][s].material.opacity = clamped ? (has ? 0.95 : 0.06) : 0.05;
      feat.present[p][s].material.color.copy(clamped && has ? COL.visual : COL.dim);
      feat.absent[p][s].material.opacity = clamped ? (has ? 0.03 : 0.38) : 0.04;
    }
  }

  // letter rings
  updateRings(letRings, buf.letters, L.let.h, (p, i, a) => CC.copy(COL.dim).lerp(COL.visual, Math.min(1, a * 1.4)));
  // phoneme rings: colour by current source of input (amber lexical ↔ rose GPC)
  updateRings(phmRings, buf.phonemes, L.phm.h, (p, i, a) => {
    const li = buf.lexIn[p * NPH + i], gi = buf.gpcIn[p * NPH + i], s = li + gi;
    const src = s > 1e-5 ? CC.copy(COL.lexical).lerp(COL.gpc, gi / s) : CC.copy(COL.white);
    return src.lerp(COL.dim, Math.max(0, 1 - a * 2.2));
  });
  const named = state.sim.result.named && cyc >= state.sim.result.cycle;
  critDiscs.forEach((d, p) => {
    const [, v] = argmax(buf.phonemes, p * NPH, NPH);
    d.material.opacity = v > state.opts.params.criterion ? 0.32 : 0.07;
    d.material.color.copy(v > state.opts.params.criterion ? COL.ok : COL.white);
  });

  // lexicons
  updateLexicon(orthLex, buf.orth);
  updateLexicon(phonLex, buf.phon);

  // GPC screen
  drawGPC(cur, t);
  const bodyOn = state.opts.rules.body;
  bodyOrb.material.color.copy(bodyOn ? COL.ext : COL.dim);
  bodyHalo.material.opacity = bodyOn ? 0.45 + 0.35 * Math.sin(time * 3) : 0;
  bodyHalo.rotation.y = time * 0.8;

  // flows
  let fi = 0;
  const top = (arr, n, k) => { const idx = []; for (let i = 0; i < n; i++) if (arr[i] > 0.015) idx.push(i); idx.sort((a, b) => arr[b] - arr[a]); return idx.slice(0, k); };
  const ringTop = (rings, p, i, h, a) => { const b = rings.base[p * rings.n + i]; return V.set(b.x, b.y + 0.04 + a * h, b.z).clone(); };
  const lexPt = (lex, i, a) => new THREE.Vector3(lex.place[i * 3], lex.place[i * 3 + 1] + a * lex.h, lex.place[i * 3 + 2]);
  const strLen = state.word.length;

  // features → letters (one beam per position)
  if (clamped) for (let p = 0; p < NPOS; p++) {
    const li = state.sim.inputLetters[p], a = buf.letters[p * NLET + li];
    const from = new THREE.Vector3(posX(p, L.feat.dx), L.feat.y - 0.75, 0);
    setFlow(fi++, from, ringTop(letRings, p, li, L.let.h, a), COL.visual, 0.25 + a * 0.8, { bend: 0.05, r: 0.016 });
  }
  // letters → orthographic lexicon: real connections of the most active words
  const topO = top(buf.orth, model.W, 5);
  if (state.opts.lexicalRoute) for (const w of topO) {
    const wa = buf.orth[w], dst = lexPt(orthLex, w, wa);
    for (let p = 0; p < Math.max(strLen + 1, model.orthWords[w].length + 1) && p < NPOS; p++) {
      const wl = model.orthLet[w * NPOS + p];
      const [tl, tv] = argmax(buf.letters, p * NLET, NLET);
      if (tl === wl) setFlow(fi++, ringTop(letRings, p, wl, L.let.h, buf.letters[p * NLET + wl]), dst, COL.lexical, tv * wa * 2.2 + 0.08, { bend: 0.18, r: 0.014 });
      else setFlow(fi++, ringTop(letRings, p, tl, L.let.h, tv), dst, COL.inhib, tv * 0.9 * (0.3 + wa), { bend: 0.18, r: 0.012, dash: 0.6 });
    }
  }
  // orthographic → phonological lexicon
  for (const w of topO) for (const u of model.o2p[w]) {
    setFlow(fi++, lexPt(orthLex, w, buf.orth[w]), lexPt(phonLex, u, buf.phon[u]), COL.lexical, buf.orth[w] * 1.6, { bend: 0.3, r: 0.02 });
  }
  // phonological lexicon → phonemes
  const topU = top(buf.phon, model.U, 3);
  if (state.opts.lexicalRoute) for (const u of topU) {
    const ua = buf.phon[u], src = lexPt(phonLex, u, ua);
    for (let p = 0; p < NPOS; p++) {
      const ph = model.phonPh[u * NPOS + p];
      setFlow(fi++, src, ringTop(phmRings, p, ph, L.phm.h, buf.phonemes[p * NPH + ph]), COL.lexical, ua * 1.5, { bend: 0.12, r: 0.013 });
      if (ph === BLANK_PH) break;
    }
  }
  // letters → GPC screen, GPC screen → phonemes
  gpcPlane.updateMatrixWorld();
  if (cur.gpc && state.opts.gpcRoute) {
    const g = cur.gpc, avail = g.letters.length + (g.terminator ? 1 : 0);
    for (let p = 0; p < avail && p < NPOS; p++) {
      const [tl, tv] = argmax(buf.letters, p * NLET, NLET);
      setFlow(fi++, ringTop(letRings, p, tl, L.let.h, tv), gpcPoint(GP.cellX(p) + GP.cellW / 2, GP.letY), COL.gpc, tv * 0.9, { bend: 0.1, r: 0.014 });
    }
    g.slots.forEach((s, p) => {
      if (s.idx === undefined) return;
      const rule = s.g >= 0 && g.graphemes[s.g] && g.graphemes[s.g].rule != null ? model.rules[g.graphemes[s.g].rule] : null;
      const colr = rule && rule.type === 'body' ? COL.ext : COL.gpc;
      setFlow(fi++, gpcPoint(GP.cellX(p) + GP.cellW / 2, GP.slotY + 100), ringTop(phmRings, p, s.idx, L.phm.h, buf.phonemes[p * NPH + s.idx]), colr, s.act * 1.2, { bend: 0.1, r: 0.018 });
    });
  }
  for (let i = fi; i < flowPool.length; i++) flowPool[i].visible = false;
  for (const m of flowPool) m.material.uniforms.uTime.value = time;

  // output readout
  const nm = model.checkNaming(buf.phonemes, state.opts.params.criterion);
  let s = '';
  for (const mx of nm.maxes) { if (mx.idx === BLANK_PH || mx.act < 0.05) break; s += phonSym(mx.idx); }
  if (named) { outDiv.className = 'outlbl named'; outDiv.innerHTML = `/${ipaStr(state.sim.result.pronunciation)}/<small>named at cycle ${state.sim.result.cycle}</small>`; }
  else { outDiv.className = 'outlbl'; outDiv.innerHTML = `${s ? '/' + s + '…/' : '…'}<small>${cyc === 0 ? 'press play' : 'not yet named'}</small>`; }

  updateDom(cyc);
}

function updateRings(rings, act, h, colorFn) {
  const { mesh, base, n, sprites } = rings;
  for (let p = 0; p < NPOS; p++) {
    const [win] = argmax(act, p * n, n);
    for (let i = 0; i < n; i++) {
      const j = p * n + i, a = act[j], b = base[j];
      M.makeScale(1 + a * 1.2, 0.02 + a * h, 1 + a * 1.2).setPosition(b.x, b.y, b.z);
      mesh.setMatrixAt(j, M);
      mesh.setColorAt(j, colorFn(p, i, a));
      const sp = sprites[j];
      sp.material.opacity = Math.min(1, 0.16 + a * 2.5);
      sp.position.y = b.y + 0.08 + a * h + (i === win && a > 0.05 ? 0.18 : 0);
      const sc = (rings === letRings ? 0.2 : 0.19) * (1 + (i === win ? Math.min(1, a * 2) * 1.3 : 0));
      sp.scale.set(sc, sc, 1);
    }
  }
  mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
  mesh.material.emissiveIntensity = 0.0;
}

function updateLexicon(lex, act) {
  const { mesh, place, N, labels, h } = lex;
  const arr = mesh.instanceMatrix.array, col = mesh.instanceColor.array;
  let tot = 0;
  for (let i = 0; i < N; i++) {
    const a = act[i]; tot += a;
    const s = 0.028 + a * 0.2, o = i * 16;
    arr[o] = s; arr[o + 5] = s; arr[o + 10] = s;
    arr[o + 12] = place[i * 3]; arr[o + 13] = place[i * 3 + 1] + a * h; arr[o + 14] = place[i * 3 + 2];
    CC.copy(COL.dim).lerp(COL.lexical, Math.min(1, a * 2.2));
    if (a > 0.5) CC.lerp(COL.white, (a - 0.5) * 0.8);
    col[i * 3] = CC.r; col[i * 3 + 1] = CC.g; col[i * 3 + 2] = CC.b;
  }
  mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
  lex.rim.material.opacity = 0.12 + Math.min(0.6, tot * 0.25);   // overall activity → lateral inhibition pressure
  const idx = []; for (let i = 0; i < N; i++) if (act[i] > 0.02) idx.push(i);
  idx.sort((a, b) => act[b] - act[a]);
  labels.forEach((l, j) => {
    const i = idx[j];
    if (i === undefined) { l.visible = false; return; }
    l.visible = true;
    l.position.set(place[i * 3], place[i * 3 + 1] + act[i] * h + 0.12, place[i * 3 + 2]);
    const name = lex === orthLex ? model.orthWords[i].toUpperCase() : '/' + ipaStr(model.phonForms[i]) + '/';
    l.element.innerHTML = `${name}<small>${act[i].toFixed(2)}</small>`;
    l.element.style.opacity = j === 0 ? 1 : 0.75;
  });
}

// ------------------------------------------------------------------------------------------
// DOM: side panel, chart, events, transport

const $ = id => document.getElementById(id);
const scrub = $('scrub');

function renderStatic() {
  const c = state.cls, w = state.word;
  let html = `<div style="font-family:var(--font-mono);font-size:22px;letter-spacing:.08em">${w}</div>`;
  if (c.lexical) {
    html += `<dl class="kv"><dt>Type</dt><dd><span class="badge" style="color:${c.regular ? 'var(--ok)' : 'var(--lexical)'}">${c.regular ? 'regular word' : 'irregular word'}</span></dd>`;
    html += `<dt>Dictionary</dt><dd>/${c.prons.map(ipaStr).join('/, /')}/</dd><dt>GPC rules give</dt><dd>/${ipaStr(c.gpc)}/</dd><dt>Frequency</dt><dd>${c.freq.toLocaleString()}</dd></dl>`;
  } else {
    html += `<dl class="kv"><dt>Type</dt><dd><span class="badge" style="color:var(--gpc)">${c.pseudohomophone ? 'pseudohomophone' : 'nonword'}</span></dd><dt>GPC rules give</dt><dd>/${ipaStr(c.gpc)}/</dd>`;
    if (c.pseudohomophone) html += `<dt>Sounds like</dt><dd>${c.homophoneOf.join(', ').toUpperCase()}</dd>`;
    html += `</dl>`;
  }
  $('stimInfo').innerHTML = html;
  const r = state.sim.result;
  $('respKv').innerHTML = `<dt>Latency</dt><dd>${r.named ? r.cycle + ' cycles' : 'no response'}</dd><dt>Criterion</dt><dd>${state.opts.params.criterion}</dd>`;
  $('cycleMax').textContent = state.N;
  scrub.max = state.N;
  // marks: GPC letter onsets + naming
  const marks = $('marks'); marks.innerHTML = '';
  const addMark = (t, txt, cls) => { if (t > state.N) return; const s = document.createElement('span'); s.className = cls; s.style.left = (t / state.N * 100) + '%'; s.textContent = txt; marks.appendChild(s); };
  if (state.opts.gpcRoute) for (let k = 0; k <= w.length; k++) { const t = TABLE1.gpcOnset + k * TABLE1.gpcInterval; addMark(t, k < w.length ? w[k] : 'end', 'g'); }
  if (r.named) addMark(r.cycle, '▲', 'n');
  // events
  const ol = $('events'); ol.innerHTML = '';
  state.events.forEach((e, i) => {
    const li = document.createElement('li'); li.dataset.kind = e.kind; li.dataset.i = i;
    li.innerHTML = `<span class="c">${e.t}</span><span>${e.text}</span>`;
    li.addEventListener('click', () => { state.t = e.t; setPlaying(false); });
    ol.appendChild(li);
  });
  $('chartKey').textContent = state.series.length ? 'winner per position · dashed = strongest rival' : '';
}

let lastCyc = -1;
function updateDom(cyc) {
  $('cycleNum').textContent = cyc;
  if (document.activeElement !== scrub) scrub.value = state.t;
  const r = state.sim.result, named = r.named && cyc >= r.cycle;
  const pron = $('pron');
  pron.className = 'pron' + (named ? ' named' : '');
  pron.textContent = named ? `/${ipaStr(r.pronunciation)}/` : (cyc ? '…' : '—');
  drawChart();
  if (cyc !== lastCyc) {
    lastCyc = cyc;
    let nowIdx = -1;
    document.querySelectorAll('#events li').forEach((li, i) => {
      const e = state.events[i]; li.classList.toggle('past', e.t <= cyc); li.classList.remove('now');
      if (e.t <= cyc) nowIdx = i;
    });
    const now = document.querySelector(`#events li[data-i="${nowIdx}"]`);
    if (now) { now.classList.add('now'); const ol = $('events'); const top = now.offsetTop - ol.offsetTop - 40; if (Math.abs(ol.scrollTop - top) > 4) ol.scrollTop = top; }
  }
}

const chart = $('chart'), cx = chart.getContext('2d');
const POS_COL = ['#7fe7ff', '#ffb547', '#ff4f9a', '#c77dff', '#7dffa8', '#ffd166', '#9bf6ff', '#ff8fab'];
function drawChart() {
  const W = chart.width, H = chart.height, pad = { l: 46, r: 12, t: 12, b: 30 };
  cx.clearRect(0, 0, W, H);
  const N = Math.max(state.N, 1), X = t => pad.l + (t / N) * (W - pad.l - pad.r), Y = a => H - pad.b - a * (H - pad.t - pad.b);
  cx.strokeStyle = 'rgba(140,160,220,0.14)'; cx.lineWidth = 1; cx.font = '20px "JetBrains Mono", monospace'; cx.fillStyle = '#8d97b5';
  for (const a of [0, 0.5, 1]) { cx.beginPath(); cx.moveTo(pad.l, Y(a)); cx.lineTo(W - pad.r, Y(a)); cx.stroke(); cx.fillText(a.toFixed(1), 4, Y(a) + 6); }
  const step = N > 150 ? 50 : 20;
  for (let t = 0; t <= N; t += step) cx.fillText(String(t), X(t) - 10, H - 6);
  const crit = state.opts.params.criterion;
  cx.setLineDash([8, 6]); cx.strokeStyle = 'rgba(125,255,168,0.6)'; cx.beginPath(); cx.moveTo(pad.l, Y(crit)); cx.lineTo(W - pad.r, Y(crit)); cx.stroke(); cx.setLineDash([]);
  const F = state.frames;
  state.series.forEach(({ p, win, comp }) => {
    const colr = POS_COL[p % POS_COL.length];
    for (const [idx, dashed] of [[win, false], [comp, true]]) {
      if (idx < 0) continue;
      cx.strokeStyle = colr; cx.globalAlpha = dashed ? 0.55 : 1; cx.lineWidth = dashed ? 2 : 3; cx.setLineDash(dashed ? [6, 6] : []);
      cx.beginPath(); cx.moveTo(X(0), Y(0));
      for (const f of F) cx.lineTo(X(f.t), Y(f.phonemes[p * NPH + idx]));
      cx.stroke();
    }
    cx.globalAlpha = 1; cx.setLineDash([]);
    const lastF = F[F.length - 1];
    if (lastF) { cx.fillStyle = colr; cx.fillText(phonSym(win), W - pad.r - 34 - p * 0, Y(lastF.phonemes[p * NPH + win]) - 6 - (p % 2) * 18); }
  });
  cx.strokeStyle = '#ffffff'; cx.globalAlpha = 0.8; cx.lineWidth = 2; cx.beginPath(); cx.moveTo(X(state.t), pad.t); cx.lineTo(X(state.t), H - pad.b); cx.stroke(); cx.globalAlpha = 1;
}

// side-panel controls
function setSwitch(el, on) { el.setAttribute('aria-checked', String(on)); }
function rerun(keepTime = false) {
  const t = state.t; simulate(state.word);
  if (keepTime) state.t = Math.min(t, state.N); else { state.t = 0; setPlaying(true); }
}
$('swLex').addEventListener('click', e => { state.opts.lexicalRoute = !state.opts.lexicalRoute; setSwitch(e.currentTarget, state.opts.lexicalRoute); rerun(); });
$('swGpc').addEventListener('click', e => { state.opts.gpcRoute = !state.opts.gpcRoute; setSwitch(e.currentTarget, state.opts.gpcRoute); rerun(); });
$('swBody').addEventListener('click', e => {
  const on = !state.opts.rules.body; state.opts.rules.body = on; setSwitch(e.currentTarget, on);
  $('bodyBox').classList.toggle('on', on);
  $('bodyStatus').textContent = on ? 'On · DRC 1.2 extension (not part of the 2001 model)' : 'Off · faithful to the 2001 rule set';
  rerun();
});
{
  const box = $('ruleToggles');
  for (const cat of RULE_CATEGORIES) {
    if (cat.id === 'body') continue;
    const n = (model.rulesByType[cat.id] || []).length;
    const row = document.createElement('div'); row.className = 'toggle';
    row.innerHTML = `<span class="lab"><span><i class="dot" style="background:${RULE_COL[cat.id]}"></i>${cat.label}</span><small>${n} rules${cat.id === 'out' ? ' · fix the phoneme string' : ''}</small></span>`;
    const sw = document.createElement('button'); sw.className = 'switch'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', 'true'); sw.setAttribute('aria-label', cat.label); sw.style.setProperty('--sw', RULE_COL[cat.id]);
    sw.addEventListener('click', () => { state.opts.rules[cat.id] = !state.opts.rules[cat.id]; setSwitch(sw, state.opts.rules[cat.id]); rerun(); });
    row.appendChild(sw); box.appendChild(row);
  }
}
for (const [id, v] of [['critFast', 0.43], ['critSlow', 0.70]]) {
  $(id).addEventListener('click', () => {
    state.opts.params.criterion = v; $('critFast').setAttribute('aria-pressed', String(v === 0.43)); $('critSlow').setAttribute('aria-pressed', String(v === 0.70));
    critDiscs.forEach(d => { d.position.y = L.phm.y + v * L.phm.h; });
    rerun();
  });
}
{
  const rows = [['Activation rate', TABLE1.activationRate], ['Frequency scale', TABLE1.frequencyScale], ['Reading-aloud criterion', TABLE1.criterion],
    ['Feature → letter excitation', TABLE1.featureLetterExc], ['Feature → letter inhibition', -TABLE1.featureLetterInh],
    ['Letter → orthographic excitation', TABLE1.letterOrthExc], ['Letter → orthographic inhibition', -TABLE1.letterOrthInh], ['Letter → letter inhibition', 0],
    ['Orthographic → phonological excitation', TABLE1.orthPhonExc], ['Orthographic → letter excitation', TABLE1.orthLetterExc], ['Orthographic → orthographic inhibition', -TABLE1.orthOrthInh],
    ['Phonological → phoneme excitation', TABLE1.phonPhonemeExc], ['Phonological → orthographic excitation', TABLE1.phonOrthExc], ['Phonological → phonological inhibition', -TABLE1.phonPhonInh],
    ['Phoneme → phonological excitation', TABLE1.phonemePhonExc], ['Phoneme → phonological inhibition', -TABLE1.phonemePhonInh], ['Phoneme → phoneme inhibition', -TABLE1.phonemePhonemeInh],
    ['GPC → phoneme excitation', TABLE1.gpcExc], ['Cycles before GPC route begins', TABLE1.gpcOnset], ['Cycles before next letter', TABLE1.gpcInterval], ['Noise and decay (all levels)', 0]];
  $('t1').innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
  $('dataNote').textContent = `Lexicons: ${model.W.toLocaleString()} spellings and ${model.U.toLocaleString()} pronunciations. The 2001 CELEX vocabulary (7,981 words) and the Rastle & Coltheart (1999b) rules were never released, so this uses the authors' later DRC 1.2 language files (Australian English) as stand-ins; latencies land near the paper's but will not match exactly.`;
}

// examples + input
{
  const ex = $('examples');
  for (const [w, t] of EXAMPLES) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.innerHTML = `${w}<small>${t}</small>`;
    b.addEventListener('click', () => { $('word').value = w; start(w); });
    ex.appendChild(b);
  }
  $('readForm').addEventListener('submit', e => {
    e.preventDefault();
    const raw = $('word').value.trim().toLowerCase();
    const clean = raw.replace(/[^a-z]/g, '');
    const hint = $('inputHint');
    if (!clean) { hint.textContent = 'Type letters a–z to read (up to 8: the model has 8 letter positions).'; hint.className = 'hint warn'; return; }
    hint.className = 'hint';
    hint.textContent = clean !== raw ? `Only letters a–z are used, so the model reads “${clean.slice(0, 8)}”.` : clean.length > 8 ? 'The model has 8 letter positions, so only the first 8 letters are read.' : 'Drag to orbit · scroll to zoom · hover any part for what it does.';
    start(clean.slice(0, 8));
  });
}
function start(w) { simulate(w); setPlaying(true); }

// transport
function setPlaying(on) {
  state.playing = on;
  $('playIcon').innerHTML = on ? '<path d="M3 2h4v12H3zm6 0h4v12H9z"/>' : '<path d="M4 2l10 6-10 6z"/>';
  $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
}
$('play').addEventListener('click', () => { if (!state.playing && state.t >= state.N) state.t = 0; setPlaying(!state.playing); });
$('restart').addEventListener('click', () => { state.t = 0; setPlaying(true); });
$('stepBack').addEventListener('click', () => { setPlaying(false); state.t = Math.max(0, Math.ceil(state.t) - 1); });
$('stepFwd').addEventListener('click', () => { setPlaying(false); state.t = Math.min(state.N, Math.floor(state.t) + 1); });
scrub.addEventListener('input', () => { setPlaying(false); state.t = +scrub.value; });
$('dur').addEventListener('input', e => { state.duration = +e.target.value; $('durLbl').textContent = `${state.duration} s`; });
$('panelToggle').addEventListener('click', () => $('side').classList.toggle('open'));
$('traceToggle').addEventListener('click', e => {
  const tr = document.querySelector('.trace'), collapsed = tr.classList.toggle('collapsed');
  e.currentTarget.textContent = collapsed ? '+' : '–';
  e.currentTarget.setAttribute('aria-expanded', String(!collapsed));
  e.currentTarget.setAttribute('aria-label', collapsed ? 'Show activation trace' : 'Hide activation trace');
  resize();
});
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
  if (e.code === 'Space') { e.preventDefault(); $('play').click(); }
  if (e.code === 'ArrowRight') $('stepFwd').click();
  if (e.code === 'ArrowLeft') $('stepBack').click();
});

// ------------------------------------------------------------------------------------------
// Hover explanations

const ray = new THREE.Raycaster(); const mouse = new THREE.Vector2(); const tip = $('tooltip');
let lastPointer = null, hoverPending = false;
renderer.domElement.addEventListener('pointermove', e => { lastPointer = e; hoverPending = true; });
renderer.domElement.addEventListener('pointerleave', () => { tip.hidden = true; lastPointer = null; });

function doHover() {
  if (!hoverPending || !lastPointer) return; hoverPending = false;
  const e = lastPointer, rect = renderer.domElement.getBoundingClientRect();
  mouse.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObjects(hitTargets, false);
  // prefer individual units over module boxes
  const unit = hits.find(h => h.instanceId !== undefined || h.object.userData.kind === 'feature');
  const hit = unit || hits[0];
  if (!hit) { tip.hidden = true; return; }
  const html = describe(hit);
  if (!html) { tip.hidden = true; return; }
  tip.innerHTML = html; tip.hidden = false;
  const x = Math.min(e.clientX + 16, innerWidth - tip.offsetWidth - 12), y = Math.min(e.clientY + 16, innerHeight - tip.offsetHeight - 12);
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
}

function modHTML(id, live) {
  const m = moduleInfo[id];
  return `<h3>${m.title}</h3><p>${m.role}</p>${live ? `<div class="live">${live}</div>` : ''}<div class="src">Coltheart et al. (2001), ${m.src}</div>`;
}
function describe(hit) {
  const o = hit.object, ud = o.userData, cyc = Math.round(state.t);
  if (ud.kind === 'feature') {
    const li = state.sim.inputLetters[ud.p], has = model.letterFeat[li][ud.f] === 1;
    return `<h3>Feature ${ud.f + 1}, position ${ud.p + 1}</h3><p>The ${SEG_NAMES[ud.f]} of the 14-stroke letter font. Each stroke has a feature-present unit (cyan) and a feature-absent unit (violet); exactly one of the pair is on.</p><div class="live">${state.t >= 1 ? `input “${letterSym(li)}”: ${has ? 'present-unit ON' : 'absent-unit ON'}` : 'not yet clamped (cycle 1)'}</div><div class="src">Coltheart et al. (2001), p. 215</div>`;
  }
  if (o === letRings.mesh || o === phmRings.mesh) {
    const isL = o === letRings.mesh, n = isL ? NLET : NPH, p = Math.floor(hit.instanceId / n), i = hit.instanceId % n;
    const a = isL ? buf.letters[hit.instanceId] : buf.phonemes[hit.instanceId];
    if (isL) return modHTML('letters', `letter unit “${letterSym(i)}” in position ${p + 1}\nactivation ${a.toFixed(3)} at cycle ${cyc}`);
    const li = buf.lexIn[hit.instanceId], gi = buf.gpcIn[hit.instanceId];
    return modHTML('phonemes', `phoneme /${phonSym(i)}/ in set ${p + 1}\nactivation ${a.toFixed(3)} at cycle ${cyc}\ninput from lexical route ${li.toFixed(4)}\ninput from GPC route   ${gi.toFixed(4)}`);
  }
  if (o === orthLex.mesh) { const w = hit.instanceId; return modHTML('orth', `${model.orthWords[w].toUpperCase()}  activation ${buf.orth[w].toFixed(3)}\nfrequency ${model.orthFreq[w].toLocaleString()} · resting bias ${(model.orthLogF[w] * TABLE1.frequencyScale).toFixed(3)}`); }
  if (o === phonLex.mesh) { const u = hit.instanceId; return modHTML('phon', `/${ipaStr(model.phonForms[u])}/ (${model.p2o[u].map(w => model.orthWords[w]).join(', ')})  activation ${buf.phon[u].toFixed(3)}`); }
  if (ud.module === 'gpc') {
    const g = frameAt(cyc).gpc;
    return modHTML('gpc', g ? `letters available: “${g.letters}”${g.terminator ? ' + end' : ''}\nassembled: /${g.slots.filter(s => !s.blank).map(s => ipa(s.sym)).join('')}/` : `idle until cycle ${TABLE1.gpcOnset}`);
  }
  if (ud.module === 'body') return modHTML('body', `currently ${state.opts.rules.body ? 'ON' : 'OFF'} · ${(model.rulesByType.body || []).length} rules`);
  if (ud.module) {
    let live = '';
    if (ud.module === 'output') { const r = state.sim.result; live = r.named ? `named /${ipaStr(r.pronunciation)}/ at cycle ${r.cycle}` : 'no response'; }
    return modHTML(ud.module, live);
  }
  return null;
}

// ------------------------------------------------------------------------------------------
// Main loop

function resize() {
  const w = host.clientWidth, h = host.clientHeight;
  renderer.setSize(w, h); composer.setSize(w, h); labelRenderer.setSize(w, h); bloom.setSize(w, h);
  camera.aspect = w / h;
  camera.position.setLength(w < 700 ? 52 : 36);
  // centre the model in the space between the left panels and the right panel
  const sideOpen = w > 900, traceOpen = w > 900 && !document.querySelector('.trace.collapsed');
  const shift = sideOpen ? ((traceOpen ? 470 : 0) - 330) / 2 : 0;
  if (shift) camera.setViewOffset(w, h, -shift, 0, w, h); else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

const clock = new THREE.Clock();
function loop() {
  const dt = Math.min(clock.getDelta(), 0.1), time = clock.elapsedTime;
  if (state.playing && state.N) {
    state.t += dt * (state.N / state.duration);
    if (state.t >= state.N) { state.t = state.N; setPlaying(false); }
  }
  controls.update();
  if (state.sim) updateScene(state.t, time);
  doHover();
  composer.render();
  labelRenderer.render(scene, camera);
  requestAnimationFrame(loop);
}

resize();
$('word').value = 'pint';
simulate('pint');
state.t = 0;
setTimeout(() => setPlaying(true), 600);
loop();
