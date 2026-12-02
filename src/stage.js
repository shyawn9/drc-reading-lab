// The 3D architecture: enclosed components, explicit pathways, and everything inside them.
// All values drawn here are read from the engine's recorded frames (see app.js → view).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { C, col, makeLabel, makeBox, makePlate, Tile, Pipe, damp, setMaxAnisotropy } from './ui3d.js';
import { NPOS, NLET, NFEAT, TABLE1, RULE_CATEGORIES } from './drc.js';
import { model, NPH, BLANK_PH, ipa, ipaStr, letterSym, phonSym, RULE_COL, TIER_NAME, TIER_SHORT, argmax, topK } from './common.js';

const PITCH = 1.3, slotX = p => (p - (NPOS - 1) / 2) * PITCH;
const NROW = 5;
// Layout (docs/SPEC.md D12–D14). Tiers run top to bottom in processing order, as in every lab of the series:
//   1. shared input – visual feature units and letter units, read by both routes (pp. 214–217)
//   2. the two routes side by side, each a framed group: the lexical route (orthographic input lexicon above
//      phonological output lexicon, pp. 214–216) on the left, the sublexical route (grapheme–phoneme rules, pp. 216–217)
//      on the right, centred on the same tier because one rule system does the whole conversion
//   3. where the routes meet – the phoneme system, where both routes' input is added together (p. 217)
// Names are shared across the series: a component keeps its name in every lab unless the model changed it (D14).
const Y0 = 13.5;                      // world y of the top edge of the input group
export const LAYOUT = {
  feat: { x: 0, y: Y0 - 1.45, w: 11.6, h: 2.3, title: 'Visual feature units', color: 'visual' },
  let: { x: 0, y: Y0 - 4.95, w: 11.6, h: 3.2, title: 'Letter units', color: 'visual' },
  orth: { x: -11.9, y: Y0 - 11.25, w: 9.6, h: 5.7, title: 'Orthographic input lexicon', color: 'lexical' },
  phon: { x: -11.9, y: Y0 - 17.75, w: 9.6, h: 5.7, title: 'Phonological output lexicon', color: 'lexical' },
  gpc: { x: 15.3, y: Y0 - 14.5, w: 15, h: 7.2, title: 'Sublexical conversion system', sub: 'grapheme–phoneme rules', color: 'gpc' },
  phm: { x: 0, y: Y0 - 23.5, w: 11.6, h: 4.6, title: 'Phoneme system', color: 'pool' },
  speech: { x: 10.6, y: Y0 - 23.5, w: 6.6, h: 2.8, title: 'Speech', color: 'ok' },
  // the semantic system is a general system, not part of either reading route: it sits outside the routes, on the
  // far side of the lexical route it connects to (x = lexical frame's left edge − 0.9 gap − half its width)
  sem: { x: -22.4, y: Y0 - 14.5, w: 5.0, h: 3.0, title: 'Semantic system', color: 'faint', ghost: true },
};
// The paper's own grouping of the components; each is drawn as a tinted frame with its label along the bottom edge.
export const GROUPS = {
  input: { members: ['feat', 'let'], color: 'visual', name: 'SHARED INPUT', detail: 'features and letters', page: 'pp. 214–217',
    title: 'Shared input: visual feature units and letter units',
    role: 'The printed string is clamped on the feature units, which drive the letter units. Both routes read the letter units: the lexical route through the orthographic input lexicon, the rule route by taking the most active letter in each position (pp. 214–217). So these two levels sit above both routes, in the colour of visual input.' },
  lex: { members: ['orth', 'phon'], color: 'lexical', left: 2.0, name: 'LEXICAL ROUTE', detail: 'whole-word lexicons', page: 'pp. 214–216',
    title: 'Lexical (non-semantic) route',
    role: 'An orthographic input lexicon and a phonological output lexicon with one unit per known word, linked one-to-one and interactive, with feedback between levels (pp. 214–216). Both lexicons are drawn together in amber. CDP+ later keeps this route unchanged.' },
  sub: { members: ['gpc'], color: 'gpc', name: 'SUBLEXICAL ROUTE', detail: 'the paper’s GPC route', page: 'pp. 216–217',
    title: 'Sublexical route (the paper’s GPC or nonlexical route)',
    role: 'A serial system of grapheme–phoneme correspondence rules: one more letter every 17 cycles, translated by trying rules in a fixed order (pp. 216–217). It assembles a pronunciation for any string, word or not. Drawn in rose. The series calls this component the sublexical conversion system; CDP+ replaces its rules with a learned network.' },
  out: { members: ['phm'], color: 'pool', name: 'WHERE THE ROUTES MEET', detail: 'both routes added', page: 'p. 217',
    title: 'Where the routes meet: the phoneme system',
    role: 'Both routes send their input to the same phoneme units, where it is added together on every cycle and rival phonemes inhibit each other (p. 217). Its colour is the mix of the two route colours; each phoneme’s fill shows how much of its input is coming from each route.' },
};
const GPAD = 0.3, GBAND = 0.8;
const vis = a => (a > 1e-4 ? Math.min(1, 0.3 + 0.7 * Math.sqrt(a)) : 0);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const leftGeo = new THREE.PlaneGeometry(1, 1); leftGeo.translate(0.5, 0, 0);
const upGeo = new THREE.PlaneGeometry(1, 1); upGeo.translate(0, 0.5, 0);
const flat = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color: col(color), transparent: true, opacity, depthWrite: false });
const WHITE = new THREE.Color('#ffffff'), TMP = new THREE.Color(), V = new THREE.Vector3();

// ------------------------------------------------------------------------------------------
// Navigation added on top of OrbitControls:
//  * trackpad pinch zooms as readily as a two-finger scroll does (browsers report a pinch as tiny
//    ctrl+wheel deltas, Safari as gesture events, so both are scaled up and replayed as ordinary wheel input);
//  * a click-and-drag (one finger on a trackpad; the right button works too) grabs the diagram plane and pans it
//    exactly under the pointer, with no easing. Nothing rotates: the diagram is flat. A click without a drag still selects.
const PINCH_GAIN = 20;
function installNavigation(host, canvas, camera, controls, stopFly) {
  const replay = (src, deltaY) => canvas.dispatchEvent(new WheelEvent('wheel', {
    deltaY: Math.max(-600, Math.min(600, deltaY)), deltaMode: 0, clientX: src.clientX, clientY: src.clientY, bubbles: true, cancelable: true,
  }));
  let lastPinchWheel = -1e9;
  host.addEventListener('wheel', e => {
    // a pinch arrives as ctrl+wheel with small pixel deltas; a mouse wheel with ctrl held sends whole notches
    if (!e.ctrlKey || e.deltaMode !== 0 || Math.abs(e.deltaY) >= 50) return;
    e.preventDefault(); e.stopPropagation(); lastPinchWheel = performance.now();
    replay(e, e.deltaY * PINCH_GAIN);
  }, { capture: true, passive: false });
  // Safari: pinch comes as gesture events carrying a cumulative scale
  let gScale = 1;
  host.addEventListener('gesturestart', e => { e.preventDefault(); gScale = 1; });
  host.addEventListener('gesturechange', e => {
    e.preventDefault();
    const s = e.scale || 1, r = s / gScale; gScale = s;
    if (performance.now() - lastPinchWheel < 200 || !(r > 0) || r === 1) return;   // already handled as wheel input
    replay(e, -100 * Math.log(r) * PINCH_GAIN);
  });
  host.addEventListener('gestureend', e => e.preventDefault());

  // drag to pan: the world point under the pointer when the button went down stays under the pointer
  controls.mouseButtons.LEFT = -1; controls.mouseButtons.RIGHT = -1;   // OrbitControls does nothing on mouse drags
  const rc = new THREE.Raycaster(), ndc = new THREE.Vector2(), grab = new THREE.Vector3(), hit = new THREE.Vector3();
  const zPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), viewPlane = new THREE.Plane(), dir = new THREE.Vector3();
  let plane = zPlane, panId = null, panMask = 2;
  function cast(x, y, pl, out) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    camera.updateMatrixWorld(); rc.setFromCamera(ndc, camera);
    const p = rc.ray.intersectPlane(pl, out);
    return p && p.distanceTo(camera.position) < 25 * camera.position.distanceTo(controls.target) ? p : null;
  }
  function end(e) {
    if (panId === null || (e && e.pointerId !== panId)) return;
    try { canvas.releasePointerCapture(panId); } catch (_) {}
    panId = null; host.classList.remove('grabbing');
  }
  host.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    if ((e.button !== 0 && e.button !== 2) || e.pointerType === 'touch') return;
    panMask = e.button === 0 ? 1 : 2;
    plane = zPlane;
    if (!cast(e.clientX, e.clientY, plane, grab)) {        // pointer off the diagram plane: use the plane facing the camera
      camera.getWorldDirection(dir); plane = viewPlane.setFromNormalAndCoplanarPoint(dir, controls.target);
      if (!cast(e.clientX, e.clientY, plane, grab)) return;
    }
    stopFly(); panId = e.pointerId; host.classList.add('grabbing');
    try { canvas.setPointerCapture(panId); } catch (_) {}
  });
  canvas.addEventListener('pointermove', e => {
    if (e.pointerId !== panId) return;
    if (!(e.buttons & panMask)) { end(e); return; }
    if (!cast(e.clientX, e.clientY, plane, hit)) return;
    grab.sub(hit); camera.position.add(grab); controls.target.add(grab);   // grab - hit: shift that brings the point back
    camera.updateMatrixWorld(); grab.add(hit);                              // restore the grabbed world point
  });
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('lostpointercapture', end);
}

export function createStage(host) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
  renderer.setClearColor(col('bg'), 1);
  host.appendChild(renderer.domElement);
  setMaxAnisotropy(Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 1200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.09; controls.minDistance = 6; controls.maxDistance = 400;
  controls.minAzimuthAngle = -0.9; controls.maxAzimuthAngle = 0.9; controls.minPolarAngle = 0.75; controls.maxPolarAngle = 2.3;
  controls.zoomSpeed = 3.2; controls.zoomToCursor = true; controls.screenSpacePanning = true;
  // The architecture is a flat diagram: rotating it shows nothing new, so the view always faces it head-on.
  controls.enableRotate = false; controls.touches.ONE = THREE.TOUCH.PAN;
  const fly = { on: false, T: new THREE.Vector3(), P: new THREE.Vector3() };
  controls.addEventListener('start', () => { fly.on = false; });
  installNavigation(host, renderer.domElement, camera, controls, () => { fly.on = false; });

  const detail = [];                     // small captions, shown only when zoomed in far enough to read
  const fine = l => { detail.push(l); return l; };
  const hits = [];                       // meshes that answer hover / click
  const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
  const addHit = (parent, w, h, x, y, userData, z = 0.03) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), hitMat); m.position.set(x, y, z); m.userData = userData; parent.add(m); hits.push(m); return m; };

  // ---- components (enclosed, titled boxes) -----------------------------------------------------

  // Dashed = part of the theory but not built into the model: the reason the paper draws the semantic system
  // and its connections dashed in its diagram of the model (docs/SPEC.md). Dashes are thin meshes, so they stay visible.
  function dashes(parent, pts, color, t = 0.06, z = 0.012, dash = 0.28, gap = 0.18) {
    const mat = new THREE.MeshBasicMaterial({ color: col(color), transparent: true, depthWrite: false });
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[i + 1], L = Math.hypot(x2 - x1, y2 - y1), ang = Math.atan2(y2 - y1, x2 - x1);
      for (let d = 0; d < L; d += dash + gap) {
        const len = Math.min(dash, L - d), c = d + len / 2, m = new THREE.Mesh(new THREE.PlaneGeometry(len, t), mat);
        m.position.set(x1 + Math.cos(ang) * c, y1 + Math.sin(ang) * c, z); m.rotation.z = ang; m.renderOrder = 0.6; parent.add(m);
      }
    }
  }
  const comps = {};
  for (const [id, L] of Object.entries(LAYOUT)) {
    const g = new THREE.Group(); g.position.set(L.x, L.y, 0); scene.add(g);
    const shadow = makePlate(L.w + 0.5, L.h + 0.5, { r: 0.45, color: '#04060b', opacity: 0.9 }); shadow.position.set(0.12, -0.14, -0.8); shadow.renderOrder = -1; g.add(shadow);
    const box = makeBox(L.w, L.h, { r: 0.32, border: 0.06, fill: L.ghost ? C.bg : C.panel, stroke: L.ghost ? C.faint : C.line, ro: 0.5 }); g.add(box);
    const title = makeLabel(L.title.toUpperCase(), { size: 0.4, weight: 700, align: 'left', color: L.ghost ? C.muted : C.text }); title.position.set(-L.w / 2 + 0.36, L.h / 2 - 0.5, 0.01); g.add(title);
    // a subtitle names the model-specific mechanism when the component's shared name is a role (docs/SPEC.md D14)
    if (L.sub) { const st = makeLabel(L.sub, { size: 0.3, weight: 500, align: 'left', color: C[L.color] }); st.position.set(-L.w / 2 + 0.36 + title.width() + 0.2, L.h / 2 - 0.5, 0.01); g.add(st); }
    const badge = makeLabel('', { size: 0.3, weight: 500, align: 'right', color: C.muted }); badge.position.set(L.w / 2 - 0.36, L.h / 2 - 0.5, 0.01); g.add(badge);
    const rule = new THREE.Mesh(new THREE.PlaneGeometry(L.w - 0.5, 0.025), flat('line')); rule.position.set(0, L.h / 2 - 0.94, 0.008); g.add(rule);
    addHit(g, L.w, L.h, 0, 0, { component: id }, 0.005);
    comps[id] = { id, ...L, g, box, titleL: title, badge, act: 0, colorC: col(L.color), top: L.y + L.h / 2, bottom: L.y - L.h / 2, left: L.x - L.w / 2, right: L.x + L.w / 2 };
  }

  // ---- groups: the paper's own units (shared input, lexical route, sublexical route, where the routes meet) ---------
  const groups = {};
  for (const [id, G] of Object.entries(GROUPS)) {
    const m = G.members.map(k => comps[k]);
    const x0 = Math.min(...m.map(c => c.left)) - GPAD - (G.left || 0), x1 = Math.max(...m.map(c => c.right)) + GPAD;
    const y1 = Math.max(...m.map(c => c.top)) + GPAD, y0 = Math.min(...m.map(c => c.bottom)) - GPAD - GBAND;
    const w = x1 - x0, h = y1 - y0, gc = col(G.color);
    const frame = makeBox(w, h, { r: 0.55, border: 0.05, fill: TMP.copy(col('bg')).lerp(gc, 0.06).getStyle(), stroke: TMP.copy(col('bg')).lerp(gc, 0.45).getStyle(), ro: -3 });
    frame.position.set((x0 + x1) / 2, (y0 + y1) / 2, -1.2); frame.border.renderOrder = -3; frame.fill.renderOrder = -2.9; scene.add(frame);
    const ly = y0 + GBAND / 2 + 0.04;
    const name = makeLabel(G.name, { size: 0.44, weight: 700, color: C[G.color], align: 'left' }); name.position.set(x0 + 0.32, ly, 0.02); scene.add(name);
    const det = makeLabel(`· ${G.detail} · ${G.page}`, { size: 0.33, weight: 500, color: C.muted, align: 'left' }); det.position.set(x0 + 0.32 + name.width() + 0.14, ly, 0.02); scene.add(det);
    const room = w - 0.64 - name.width() - 0.14; if (det.width() > room) det.setScale(room / det.width());   // the label never runs past its frame
    addHit(scene, name.width() + det.width() + 0.5, GBAND, x0 + 0.32 + (name.width() + det.width() + 0.14) / 2, ly, { group: id }, 0.04);
    groups[id] = { ...G, x0, x1, y0, y1, frame };
  }

  // ---- 1. visual feature units -------------------------------------------------------------------
  const feat = { print: [], key: null };
  {
    const g = comps.feat.g;
    feat.mesh = new THREE.InstancedMesh(new THREE.CircleGeometry(0.058, 14), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), NPOS * NFEAT);
    feat.mesh.renderOrder = 3; g.add(feat.mesh);
    const m4 = new THREE.Matrix4();
    for (let p = 0; p < NPOS; p++) {
      const x = slotX(p);
      const l = makeLabel('', { size: 0.6, font: 'mono', weight: 600 }); l.position.set(x, -0.18, 0.01); g.add(l); feat.print.push(l);
      for (let f = 0; f < NFEAT; f++) { m4.makeTranslation(x + ((f % 7) - 3) * 0.15, -0.72 - Math.floor(f / 7) * 0.19, 0.01); feat.mesh.setMatrixAt(p * NFEAT + f, m4); feat.mesh.setColorAt(p * NFEAT + f, col('faint')); }
      addHit(g, PITCH - 0.1, 1.2, x, -0.5, { unit: { type: 'feat', p } });
    }
  }

  // ---- 2. letter units -----------------------------------------------------------------------------
  const letters = [];
  {
    const g = comps.let.g;
    for (let p = 0; p < NPOS; p++) {
      const x = slotX(p);
      const main = new Tile({ w: 1.04, h: 1.24, size: 0.72, font: 'mono', color: C.visual }); main.group.position.set(x, -0.14, 0.01); g.add(main.group);
      const r1 = new Tile({ w: 0.48, h: 0.5, size: 0.3, font: 'mono', color: C.visual, r: 0.07 }); r1.group.position.set(x - 0.27, -1.17, 0.01); g.add(r1.group);
      const r2 = new Tile({ w: 0.48, h: 0.5, size: 0.3, font: 'mono', color: C.visual, r: 0.07 }); r2.group.position.set(x + 0.27, -1.17, 0.01); g.add(r2.group);
      addHit(g, 1.04, 1.24, x, -0.14, { unit: { type: 'letter', p, rank: 0 } });
      addHit(g, 0.48, 0.5, x - 0.27, -1.17, { unit: { type: 'letter', p, rank: 1 } });
      addHit(g, 0.48, 0.5, x + 0.27, -1.17, { unit: { type: 'letter', p, rank: 2 } });
      letters.push({ main, rivals: [r1, r2], top: [26, 0, 0] });
    }
  }

  // ---- 3 & 4. lexicons: named candidates, why each is supported or opposed, how active it is -------
  function buildLexicon(comp, kind) {
    const g = comp.g, rows = [];
    const sub = fine(makeLabel('', { size: 0.25, weight: 500, color: C.muted, align: 'left' })); sub.position.set(-comp.w / 2 + 0.36, comp.h / 2 - 1.32, 0.01); g.add(sub);
    comp.badge.position.y = comp.h / 2 - 1.32;   // the title is long, so the onset note goes on the line below it
    const rowY = i => comp.h / 2 - 1.95 - i * 0.72;
    const cx0 = -comp.w / 2 + 0.66, bx = cx0 + 7 * 0.66 + 0.5;
    for (let i = 0; i < NROW; i++) {
      const rg = new THREE.Group(); rg.position.set(0, rowY(i), 0.01); g.add(rg);
      const cells = [];
      for (let k = 0; k < NPOS; k++) { const t = new Tile({ w: 0.6, h: 0.6, size: 0.42, font: kind === 'orth' ? 'mono' : 'ipa', r: 0.08, color: C.lexical }); t.group.position.set(cx0 + k * 0.66, 0, 0); rg.add(t.group); cells.push(t); }
      const barBg = new THREE.Mesh(leftGeo, flat('bg')); barBg.scale.set(2.2, 0.34, 1); barBg.position.set(bx, 0, 0); rg.add(barBg);
      const bar = new THREE.Mesh(leftGeo, flat('lexical')); bar.scale.set(0.001, 0.34, 1); bar.position.set(bx, 0, 0.004); rg.add(bar);
      const val = makeLabel('', { size: 0.4, font: 'mono', weight: 500, align: 'left', color: C.muted }); val.position.set(bx + 2.3, 0, 0.01); rg.add(val);
      const mark = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.6), flat('text', 0)); mark.position.set(-comp.w / 2 + 0.2, 0, 0); rg.add(mark);
      addHit(rg, comp.w - 0.3, 0.66, 0, 0, { unit: { type: kind, row: i } });
      rows.push({ g: rg, cells, bar, val, mark, y: rowY(i), unit: -1 });
    }
    const my = -comp.h / 2 + 0.36;
    const mLabel = fine(makeLabel(`competition: every unit inhibits every other (−${kind === 'orth' ? TABLE1.orthOrthInh : TABLE1.phonPhonInh})`, { size: 0.23, weight: 500, color: C.inhib, align: 'left' }));
    mLabel.position.set(-comp.w / 2 + 0.36, my, 0.01); g.add(mLabel);
    const mBg = new THREE.Mesh(leftGeo, flat('bg')); mBg.scale.set(1.9, 0.18, 1); mBg.position.set(comp.w / 2 - 2.25, my, 0.01); g.add(mBg);
    const mBar = new THREE.Mesh(leftGeo, flat('inhib')); mBar.scale.set(0.001, 0.18, 1); mBar.position.set(comp.w / 2 - 2.25, my, 0.014); g.add(mBar);
    return { comp, kind, rows, rowY, sub, mBar, cands: [], barX: bx };
  }
  const orthLex = buildLexicon(comps.orth, 'orth'), phonLex = buildLexicon(comps.phon, 'phon');

  // ---- 5. GPC rule system: the sublexical conversion stage ----------------------------------------
  const gpc = { tray: [], brackets: [], ruleL: [], tierL: [], conn: [], out: [], outVal: [], ladder: [] };
  const GX = -1.95, gX = p => GX + slotX(p);       // the eight slots sit in the left part of the box
  {
    const c = comps.gpc, g = c.g, left = -c.w / 2 + 0.36;
    const cap = (text, x, y, color = C.muted, size = 0.24, align = 'left') => { const l = makeLabel(text, { size, weight: 600, color, align }); l.position.set(x, y, 0.01); g.add(l); return l; };
    fine(cap('LETTERS RECEIVED', left, 2.36));
    gpc.clock = cap('', 3.35, 2.36, C.gpc, 0.32, 'right');
    const trayY = 1.42;
    for (let p = 0; p < NPOS; p++) {
      const t = new Tile({ w: 1.12, h: 1.3, size: 0.74, font: 'mono', color: C.visual }); t.group.position.set(gX(p), trayY, 0.01); g.add(t.group); gpc.tray.push(t);
      addHit(g, 1.12, 1.3, gX(p), trayY, { unit: { type: 'gpcLetter', p } });
    }
    gpc.cdBg = new THREE.Mesh(leftGeo, flat('line')); gpc.cdBg.scale.set(1.12, 0.09, 1); g.add(gpc.cdBg);
    gpc.cd = new THREE.Mesh(leftGeo, flat('gpc')); gpc.cd.scale.set(0.001, 0.09, 1); g.add(gpc.cd);
    gpc.cdY = trayY - 0.8; gpc.trayY = trayY;
    gpc.unseen = makeLabel('', { size: 0.27, weight: 600, color: C.ok }); gpc.unseen.position.set(0, 0.36, 0.01); g.add(gpc.unseen);
    gpc.unseenBar = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), flat('ok', 0.8)); gpc.unseenBar.visible = false; g.add(gpc.unseenBar);
    gpc.brY = 0.38; gpc.ruleY = -0.08; gpc.tierY = -0.5; gpc.outY = -1.85;
    for (let i = 0; i < NPOS; i++) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), flat('gpc')); b.position.set(0, gpc.brY, 0.01); b.visible = false; g.add(b); gpc.brackets.push(b);
      const rl = makeLabel('', { size: 0.4, font: 'ipa', weight: 600 }); rl.position.set(0, gpc.ruleY, 0.01); g.add(rl); gpc.ruleL.push(rl);
      const tl = fine(makeLabel('', { size: 0.24, weight: 600 })); tl.position.set(0, gpc.tierY, 0.01); g.add(tl); gpc.tierL.push(tl);
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
      const ln = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: col('gpc'), transparent: true, opacity: 0.9 })); ln.visible = false; ln.frustumCulled = false; g.add(ln); gpc.conn.push(ln);
      const o = new Tile({ w: 1.12, h: 1.3, size: 0.56, font: 'ipa', color: C.gpc }); o.group.position.set(gX(i), gpc.outY, 0.01); g.add(o.group); gpc.out.push(o);
      const ov = fine(makeLabel('', { size: 0.23, font: 'mono', weight: 500, color: C.muted })); ov.position.set(gX(i), gpc.outY - 0.88, 0.01); g.add(ov); gpc.outVal.push(ov);
      addHit(g, 1.12, 1.3, gX(i), gpc.outY, { unit: { type: 'gpcOut', p: i } });
    }
    fine(cap('PHONEMES SENT ON · strength = .055 × mean activation of the letters used', left, -3.22, C.muted, 0.22));
    const div = new THREE.Mesh(new THREE.PlaneGeometry(0.025, c.h - 1.4), flat('line')); div.position.set(3.72, -0.42, 0.008); g.add(div);
    const rx = 4.05;
    cap('RULE SEARCH ORDER', rx, 2.36, C.muted, 0.26);
    ['multi', 'cs', 'two', 'mphon', 'sing'].forEach((tier, i) => {
      const name = makeLabel('', { size: 0.34, weight: 600, color: C.muted, align: 'left' }); name.position.set(rx, 1.8 - i * 0.52, 0.01); g.add(name);
      addHit(g, 3.3, 0.5, rx + 1.6, 1.8 - i * 0.52, { unit: { type: 'tier', tier } });
      gpc.ladder.push({ tier, name, label: `${i + 1}  ${{ multi: 'multi-letter', cs: 'context-sensitive', two: 'two-letter', mphon: 'x → ks', sing: 'single letter' }[tier]}` });
    });
    gpc.outRule = makeLabel('then output rules', { size: 0.34, weight: 600, color: C.muted, align: 'left' }); gpc.outRule.position.set(rx, -0.86, 0.01); g.add(gpc.outRule);
    addHit(g, 3.3, 0.5, rx + 1.6, -0.86, { unit: { type: 'tier', tier: 'out' } });
    gpc.outRuleEx = makeLabel('', { size: 0.28, font: 'ipa', weight: 500, color: RULE_COL.out, align: 'left' }); gpc.outRuleEx.position.set(rx, -1.3, 0.01); g.add(gpc.outRuleEx);
    gpc.lamp = new THREE.Mesh(new THREE.CircleGeometry(0.13, 24), flat('faint')); gpc.lamp.position.set(rx + 0.15, -1.96, 0.01); g.add(gpc.lamp);
    gpc.halo = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.25, 32), flat('ext', 0)); gpc.halo.position.copy(gpc.lamp.position); g.add(gpc.halo);
    gpc.bodyL = makeLabel('', { size: 0.31, weight: 700, color: C.muted, align: 'left' }); gpc.bodyL.position.set(rx + 0.46, -1.96, 0.01); g.add(gpc.bodyL);
    gpc.bodyS = fine(makeLabel('', { size: 0.2, weight: 500, color: C.muted, align: 'left' })); gpc.bodyS.position.set(rx + 0.46, -2.3, 0.01); g.add(gpc.bodyS);
    addHit(g, 3.3, 0.7, rx + 1.6, -2.08, { unit: { type: 'body' } });
    gpc.reparse = makeLabel('', { size: 0.33, font: 'ipa', weight: 700, color: C.gpc, align: 'left' }); gpc.reparse.position.set(rx, -2.86, 0.01); g.add(gpc.reparse);
    gpc.reparseS = fine(makeLabel('', { size: 0.2, weight: 500, color: C.muted, align: 'left' })); gpc.reparseS.position.set(rx, -3.2, 0.01); g.add(gpc.reparseS);
  }

  // ---- 6. phoneme system: one bucket per position, filling toward the criterion --------------------
  const phm = [];
  {
    const g = comps.phm.g, by = -0.42, bh = 2.2;
    for (let p = 0; p < NPOS; p++) {
      const x = slotX(p);
      const main = new Tile({ w: 0.8, h: bh, size: 0.5, font: 'ipa', color: C.lexical }); main.group.position.set(x - 0.17, by, 0.01); g.add(main.group);
      const rival = new Tile({ w: 0.34, h: bh, size: 0.2, font: 'ipa', color: C.gpc, r: 0.07 }); rival.group.position.set(x + 0.44, by, 0.01); g.add(rival.group);
      const crit = new THREE.Mesh(new THREE.PlaneGeometry(1.22, 0.035), flat('ok', 0.8)); crit.position.set(x + 0.02, 0, 0.02); crit.renderOrder = 6; g.add(crit);
      const inLex = new THREE.Mesh(upGeo, flat('lexical')); inLex.position.set(x - 0.36, by + bh / 2 + 0.08, 0.01); inLex.scale.set(0.2, 0.001, 1); g.add(inLex);
      const inGpc = new THREE.Mesh(upGeo, flat('gpc')); inGpc.position.set(x + 0.02, by + bh / 2 + 0.08, 0.01); inGpc.scale.set(0.2, 0.001, 1); g.add(inGpc);
      const val = makeLabel('', { size: 0.3, font: 'mono', weight: 500, color: C.muted }); val.position.set(x - 0.17, by - bh / 2 - 0.32, 0.01); g.add(val);
      const vs = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.05), flat('inhib', 0)); vs.position.set(x + 0.2, by + bh / 2 - 0.3, 0.02); g.add(vs);
      addHit(g, 0.8, bh, x - 0.17, by, { unit: { type: 'phoneme', p, rank: 0 } });
      addHit(g, 0.34, bh, x + 0.44, by, { unit: { type: 'phoneme', p, rank: 1 } });
      phm.push({ main, rival, crit, inLex, inGpc, val, vs, top: [BLANK_PH, 0], by, bh });
    }
    const cl = makeLabel('criterion', { size: 0.28, weight: 600, color: C.ok, align: 'left' }); cl.position.set(slotX(7) + 0.66, 0, 0.02); g.add(cl); phm.critLabel = cl;
  }

  // ---- 7. speech + semantic placeholder ------------------------------------------------------------
  const speech = {};
  {
    const g = comps.speech.g;
    speech.text = makeLabel('', { size: 0.8, font: 'ipa', weight: 600 }); speech.text.position.set(0, -0.2, 0.01); g.add(speech.text);
    speech.sub = makeLabel('', { size: 0.3, weight: 500, color: C.muted }); speech.sub.position.set(0, -0.98, 0.01); g.add(speech.sub);
    const s = comps.sem.g, sw = comps.sem.w / 2, sh = comps.sem.h / 2;
    dashes(s, [[-sw, sh], [sw, sh], [sw, -sh], [-sw, -sh], [-sw, sh]], 'muted');
    for (const [t, y] of [['reading via word meaning', 0.05], ['part of the theory', -0.4], ['not built', -0.85]]) { const l = makeLabel(t, { size: 0.3, weight: 600, color: C.muted }); l.position.set(0, y, 0.01); s.add(l); }
    for (const [x1, y1, x2, y2] of [[comps.sem.right, comps.sem.y + 0.9, comps.orth.left, comps.orth.top - 0.62], [comps.sem.right, comps.sem.y - 0.9, comps.phon.left, comps.phon.bottom + 0.32]]) dashes(scene, [[x1, y1], [x2, y2]], 'muted', 0.045, 0.03);
  }

  // ---- pathways between components (Fig. 7): arrowhead = excitation, round end = inhibition --------
  const pipes = {};
  const PATHS = [
    // id, from comp/side/x, to comp/side/x, kind, colour, weight chip, lesion group
    ['FLe', 'feat', 'bottom', -0.7, 'let', 'top', -0.7, 'exc', 'visual', '+.005', null, 'Features → letters (excitation)', 'Each feature unit excites every letter that has that feature (.005). One direction only: letters never feed back to features.'],
    ['FLi', 'feat', 'bottom', 0.7, 'let', 'top', 0.7, 'inh', 'inhib', '−.15', null, 'Features → letters (inhibition)', 'Each feature unit inhibits every letter that lacks that feature (.15), which is why only the right letter survives.'],
    ['LOe', 'let', 'left', 0.5, 'orth', 'top', 3.4, 'exc', 'lexical', '+.07', 'lex', 'Letters → orthographic input lexicon (excitation)', 'A letter in position N excites every word that has that letter in position N (.07).'],
    ['LOi', 'let', 'left', -0.3, 'orth', 'top', 4.0, 'inh', 'inhib', '−.435', 'lex', 'Letters → orthographic input lexicon (inhibition)', 'The same letter inhibits every word that does not have it in that position (.435). One wrong letter outweighs six right ones.'],
    ['OLe', 'orth', 'top', 4.55, 'let', 'left', -1.1, 'exc', 'lexical', '+.30', null, 'Orthographic input lexicon → letters (feedback)', 'Active words feed excitation back to their own letters (.30). This is the interactive part of interactive activation.'],
    ['LG', 'let', 'right', 0.4, 'gpc', 'top', -1.95, 'exc', 'gpc', '1 letter / 17 cycles', 'gpc', 'Letters → sublexical conversion system', 'The sublexical route reads the most active letter in each position, but only one more position every 17 cycles, starting at cycle 10. Feed-forward only.'],
    ['PPh', 'phon', 'right', 0.6, 'phm', 'top', -2.4, 'exc', 'lexical', '+.14', 'lex', 'Phonological output lexicon → phonemes', 'An active pronunciation excites each of its phonemes in the right position (.14), all positions in parallel. No inhibition on this pathway in Table 1.'],
    ['PhPe', 'phm', 'top', -3.4, 'phon', 'right', -0.2, 'exc', 'lexical', '+.04', null, 'Phonemes → phonological output lexicon (excitation)', 'Active phonemes feed back to every pronunciation that contains them in that position (.04).'],
    ['PhPi', 'phm', 'top', -4.4, 'phon', 'right', -1.0, 'inh', 'inhib', '−.16', null, 'Phonemes → phonological output lexicon (inhibition)', 'Active phonemes inhibit every pronunciation that does not contain them in that position (.16). This is how GPC output can push the lexicon around.'],
    ['GPh', 'gpc', 'bottom', -5.2, 'phm', 'top', 3.4, 'exc', 'gpc', '+.055', 'gpc', 'Sublexical conversion system → phonemes', 'Each assembled phoneme is excited by .055 × the mean activation of the letters it came from, on every cycle. It adds to whatever the lexical route is sending.'],
  ];
  const chips = {};
  const anchor = (id, side, off) => {
    const c = comps[id];
    if (side === 'top') return [new THREE.Vector3(c.x + off, c.top, 0.03), new THREE.Vector3(0, 1, 0)];
    if (side === 'bottom') return [new THREE.Vector3(c.x + off, c.bottom, 0.03), new THREE.Vector3(0, -1, 0)];
    if (side === 'left') return [new THREE.Vector3(c.left, c.y + off, 0.03), new THREE.Vector3(-1, 0, 0)];
    return [new THREE.Vector3(c.right, c.y + off, 0.03), new THREE.Vector3(1, 0, 0)];
  };
  // weight chips: curved pathways get their chip beside the end where the pathway still runs level, outside every group frame
  const CHIP_AT = { LOe: 'a-left', LOi: 'a-left', OLe: 'b-left', LG: 'a-right', PPh: 'a-right', PhPe: 'b-right', PhPi: 'b-right' };
  for (const [id, fc, fs, fx, tc, ts, tx, kind, color, weight, lesion, title, role] of PATHS) {
    const [a, da] = anchor(fc, fs, fx), [b, db] = anchor(tc, ts, tx);
    const dy = b.y - a.y, k = Math.max(0.9, 0.45 * Math.max(Math.abs(b.x - a.x), Math.abs(dy)));
    const p = new Pipe(scene, { kind, color, radius: 0.055 });
    p.setEnds(a, b, da.clone().multiplyScalar(k).setZ(0.35), db.clone().multiplyScalar(k).setZ(0.35));
    p.lesion = lesion; p.info = { title, role }; pipes[id] = p;
    const at = CHIP_AT[id], chip = makeLabel(weight, { size: 0.36, font: 'mono', weight: 600, color: C[color], align: at && at.endsWith('left') ? 'right' : 'left' });
    p.point(0.5, V);
    if (at) { const e = at[0] === 'a' ? a : b; chip.position.set(e.x + (at.endsWith('left') ? -0.48 : 0.48), e.y + 0.27, 0.45); }
    else chip.position.set(V.x + 0.2, V.y, 0.45);
    scene.add(chip); chips[id] = chip;
    addHit(scene, Math.abs(b.x - a.x) + 0.6, Math.abs(dy) + 0.5, (a.x + b.x) / 2, (a.y + b.y) / 2, { pipe: id }, 0.2);
  }
  { // phonemes → speech
    const p = new Pipe(scene, { kind: 'exc', color: 'ok', radius: 0.055 });
    const a = new THREE.Vector3(comps.phm.x + comps.phm.w / 2, comps.phm.y, 0.03), b = new THREE.Vector3(comps.speech.x - comps.speech.w / 2, comps.speech.y, 0.03);
    p.setEnds(a, b, new THREE.Vector3(0.5, 0, 0.1), new THREE.Vector3(-0.5, 0, 0.1)); p.info = { title: 'Phonemes → speech', role: 'When the naming criterion is met, the most active phoneme in each set is read out, left to right.' }; pipes.PhS = p;
  }
  // one-to-one links between a spelling and its pronunciation (orthographic ↔ phonological), both ways
  const links = [];
  for (let i = 0; i < NROW + 2; i++) links.push({ down: new Pipe(scene, { kind: 'exc', color: 'lexical', radius: 0.036 }), up: new Pipe(scene, { kind: 'exc', color: 'lexical', radius: 0.036 }) });
  const lexGap = (comps.orth.bottom + comps.phon.top) / 2;
  const linkChip = makeLabel('+.20 each way', { size: 0.32, font: 'mono', weight: 600, color: C.lexical, align: 'left' });
  linkChip.position.set(comps.orth.left + 0.4, lexGap, 0.45); scene.add(linkChip);
  addHit(scene, 2.6, comps.orth.top - comps.phon.bottom, comps.orth.left - 1.2, (comps.orth.top + comps.phon.bottom) / 2, { pipe: 'OP' }, 0.2);
  pipes.OP = { info: { title: 'Orthographic ↔ phonological output lexicon', role: 'Each spelling is linked one-to-one with its pronunciation, with excitation in both directions (.20 each way) and no inhibition. Homophones share a phonological unit; homographs have two.' } };

  scene.traverse(o => { if ((o.isMesh || o.isLine) && o.renderOrder === 0) o.renderOrder = 3; });

  // ---- per-run static setup ---------------------------------------------------------------------------
  let run = null, word = '';
  function setRun(r, w) {
    run = r; word = w;
    for (let p = 0; p < NPOS; p++) feat.print[p].setText(p < w.length ? w[p] : '');
    for (const [lex, list] of [[orthLex, r.cands.orth], [phonLex, r.cands.phon]]) {
      lex.cands = list;
      lex.sub.setText(lex.kind === 'orth' ? `${model.W.toLocaleString()} spellings · top ${list.length} shown` : `${model.U.toLocaleString()} pronunciations · top ${list.length} shown`);
      lex.rows.forEach((row, j) => {
        const u = list[j]; row.unit = u === undefined ? -1 : u; row.g.visible = u !== undefined; if (u === undefined) return;
        row.y = lex.rowY(j);
        const len = lex.kind === 'orth' ? Math.max(model.orthWords[u].length, w.length) : model.phonForms[u].length;
        row.cells.forEach((cell, k) => {
          cell.group.visible = k < len;
          if (k < len) cell.label.setText(lex.kind === 'orth' ? (k < model.orthWords[u].length ? model.orthWords[u][k] : '·') : ipa(model.phonForms[u][k]));
        });
      });
    }
    lastGpcKey = null;
  }

  // ---- per-frame update ------------------------------------------------------------------------------
  let lastGpcKey = null, selected = null, hovered = null, lodOn = null, lastBody = false;
  const mixCol = (a, b, t) => TMP.copy(a).lerp(b, Math.min(1, Math.max(0, t)));
  const cVisual = col('visual'), cLex = col('lexical'), cGpc = col('gpc'), cInh = col('inhib'), cOk = col('ok'), cExt = col('ext'), cLine = col('line'), cMuted = col('muted'), cFaint = col('faint'), cText = col('text'), cBg = col('bg');

  function update(view, dt) {
    if (!run) return;
    const { t, cyc, frac, buf, cur, opts, sim, time, cps } = view;
    const P = TABLE1, crit = opts.params.criterion, clamped = t >= 1;
    const beadMix = 1 - smooth(3.5, 7, cps), flowMix = smooth(2.5, 6, cps);

    // 1. features: cyan = feature-present unit on, violet = feature-absent unit on (complement coding)
    const fkey = word + clamped;
    if (fkey !== feat.key) {
      feat.key = fkey;
      for (let p = 0; p < NPOS; p++) {
        const fv = model.letterFeat[sim.inputLetters[p]];
        feat.print[p].setOpacity(clamped ? 1 : 0.3);
        for (let f = 0; f < NFEAT; f++) feat.mesh.setColorAt(p * NFEAT + f, !clamped ? TMP.copy(cFaint).multiplyScalar(0.7) : fv[f] === 1 ? cVisual : TMP.copy(cInh).multiplyScalar(0.55));
      }
      feat.mesh.instanceColor.needsUpdate = true;
    }
    // 2. letters: the winner in each position, plus its two strongest rivals
    let letMean = 0;
    for (let p = 0; p < NPOS; p++) {
      const L = letters[p], top = topK(buf.letters, p * NLET, NLET, 3); L.top = top;
      const a0 = buf.letters[p * NLET + top[0]];
      if (p < Math.max(1, word.length)) letMean += a0 / Math.max(1, word.length);
      L.main.label.setText(a0 > 0.003 ? letterSym(top[0]) : ''); L.main.set(a0, cVisual);
      L.main.label.setColor(top[0] === 26 ? cMuted : cText);
      L.main.box.setStroke(mixCol(cLine, cVisual, a0 * 1.5));
      L.rivals.forEach((r, i) => {
        const a = buf.letters[p * NLET + top[i + 1]], show = a > 0.012;
        r.group.visible = show; if (show) { r.label.setText(letterSym(top[i + 1])); r.set(Math.min(1, a * 3), cInh); }
      });
    }
    // 3 & 4. lexicons
    const actOrth = updateLexicon(orthLex, buf.orth, buf, dt, view), actPhon = updateLexicon(phonLex, buf.phon, buf, dt, view);
    // one-to-one links
    let li = 0;
    orthLex.rows.forEach((ro, i) => {
      if (ro.unit < 0) return;
      for (const u of model.o2p[ro.unit]) {
        const j = phonLex.cands.indexOf(u); if (j < 0 || li >= links.length) continue;
        const rp = phonLex.rows[j], lk = links[li];
        const x = comps.orth.left, ay = comps.orth.y + ro.y, by = comps.phon.y + rp.y, bulge = 0.9 + 0.18 * li;
        lk.down.setEnds(new THREE.Vector3(x, ay + 0.12, 0.03), new THREE.Vector3(x, by - 0.12, 0.03), new THREE.Vector3(-bulge, 0, 0.25), new THREE.Vector3(-bulge, 0, 0.25));
        lk.up.setEnds(new THREE.Vector3(x, by + 0.12, 0.03), new THREE.Vector3(x, ay - 0.12, 0.03), new THREE.Vector3(-bulge - 0.5, 0, 0.25), new THREE.Vector3(-bulge - 0.5, 0, 0.25));
        lk.down.setVisible(true); lk.up.setVisible(true);
        lk.down.update(vis(buf.orth[ro.unit]), frac, beadMix, flowMix, time); lk.up.update(vis(buf.phon[u]), frac, beadMix, flowMix, time);
        li++;
      }
    });
    for (; li < links.length; li++) { links[li].down.setVisible(false); links[li].up.setVisible(false); }

    // 5. GPC stage
    updateGPC(view, dt);

    // 6. phonemes
    let phmMean = 0, nSets = 0;
    const named = sim.result.named && t >= sim.result.cycle;
    for (let p = 0; p < NPOS; p++) {
      const B = phm[p], top = topK(buf.phonemes, p * NPH, NPH, 2); B.top = top;
      const a0 = buf.phonemes[p * NPH + top[0]], a1 = buf.phonemes[p * NPH + top[1]];
      const lx = buf.lexIn[p * NPH + top[0]], gx = buf.gpcIn[p * NPH + top[0]], s = lx + gx;
      const src = s > 1e-5 ? TMP.copy(cLex).lerp(cGpc, gx / s) : TMP.copy(cMuted);
      B.main.set(a0, src); B.main.label.setText(a0 > 0.004 ? phonSym(top[0]) : ''); B.main.label.setColor(top[0] === BLANK_PH ? cMuted : cText);
      B.main.box.setStroke(a0 > crit ? cOk : mixCol(cLine, cText, a0));
      const showR = a1 > 0.03;
      B.rival.group.visible = showR;
      if (showR) { const l1 = buf.lexIn[p * NPH + top[1]], g1 = buf.gpcIn[p * NPH + top[1]], s1 = l1 + g1; B.rival.set(a1, s1 > 1e-5 ? TMP.copy(cLex).lerp(cGpc, g1 / s1) : TMP.copy(cInh)); B.rival.label.setText(phonSym(top[1])); B.rival.label.position.y = -B.bh / 2 + 0.22 + a1 * (B.bh - 0.1); }
      B.vs.material.opacity = showR ? Math.min(1, a1 * 3) : 0;
      B.crit.position.y = B.by - B.bh / 2 + 0.05 + crit * (B.bh - 0.1);
      B.crit.material.opacity = a0 > crit ? 1 : 0.55;
      B.inLex.scale.y = Math.max(0.001, Math.min(0.42, lx * 4)); B.inGpc.scale.y = Math.max(0.001, Math.min(0.42, gx * 9));
      B.val.setText(a0 > 0.004 ? a0.toFixed(2).replace(/^0/, '') : ''); B.val.setColor(a0 > crit ? cOk : cMuted);
      if (a0 > 0.004) { phmMean += a0; nSets++; }
    }
    phm.critLabel.position.y = phm[0].crit.position.y;
    phm.critLabel.setText(String(crit).replace(/^0/, ''));
    // 7. speech
    if (named) { speech.text.setText('/' + ipaStr(sim.result.pronunciation) + '/'); speech.text.setColor(cOk); speech.sub.setText(`named at cycle ${sim.result.cycle}`); }
    else {
      const nm = view.naming; let s = ''; for (const mx of nm.maxes) { if (mx.idx === BLANK_PH || mx.act < 0.05) break; s += phonSym(mx.idx); }
      speech.text.setText(s ? '/' + s + '…/' : '…'); speech.text.setColor(cMuted);
      speech.sub.setText(cyc === 0 ? 'waiting for input' : !sim.result.named && cyc >= view.N ? 'no response' : s ? 'leading so far · not yet named' : 'not yet named');
    }

    // pathways: one pulse per cycle while slow, a stream when fast
    const c = Math.min(cyc, view.N), sig = run.sig;
    for (const id in sig) {
      const p = pipes[id]; if (!p || !p.update) continue;
      const cut = (p.lesion === 'lex' && !opts.lexicalRoute) || (p.lesion === 'gpc' && !opts.gpcRoute);
      p.update(sig[id][c], frac, beadMix, flowMix, time, { cut });
      if (chips[id]) chips[id].setOpacity(cut ? 0.35 : 0.55 + 0.45 * Math.min(1, sig[id][c] * 2));
    }
    pipes.PhS.update(named ? 1 : 0, (time * 0.7) % 1, 1, 0, time);

    // component frames: glow with activity, blink when a pulse lands
    const acts = { feat: clamped ? 0.8 : 0, let: letMean, orth: actOrth, phon: actPhon, gpc: cur.gpc && opts.gpcRoute ? 0.45 + 0.55 * Math.min(1, cur.gpc.letters.length / Math.max(1, word.length)) : 0, phm: nSets ? phmMean / nSets : 0, speech: named ? 1 : 0, sem: 0 };
    const land = Math.exp(-frac / 0.28) * beadMix, prev = Math.max(0, c - 1);
    const arriving = { let: Math.max(sig.FLe[prev], sig.OLe[prev]), orth: sig.LOe[prev], phon: Math.max(run.sigOP[prev], sig.PhPe[prev]), gpc: sig.LG[prev], phm: Math.max(sig.PPh[prev], sig.GPh[prev]), feat: c === 1 ? 1 : 0 };
    for (const id in comps) {
      const cm = comps[id]; if (cm.ghost) continue;
      cm.act = damp(cm.act, acts[id] || 0, dt, 0.15);
      const pulse = (arriving[id] || 0) * land * 0.6;
      cm.hov = damp(cm.hov || 0, hovered === id ? 1 : 0, dt, 0.08);
      TMP.copy(cLine).lerp(cm.colorC, Math.min(1, cm.act * 1.1 + 0.08 * (cm.act > 0.001 ? 1 : 0))).lerp(WHITE, Math.min(0.85, pulse + (selected === id ? 0.45 : 0) + cm.hov * 0.35));
      cm.box.setStroke(TMP);
      const on = run.onsets[id];
      if (on) cm.badge.setText(cyc >= on.active && on.active > 0 ? `input from cycle ${on.input} · active from ${on.active}` : cyc >= on.input && on.input > 0 ? `input from cycle ${on.input} · not yet active` : on.note && cyc < on.input ? on.note : '');
    }
    comps.feat.badge.setText(clamped ? 'clamped on cycle 1' : '');
    comps.gpc.badge.setText(!opts.gpcRoute ? 'route switched off' : cyc >= P.gpcOnset ? `since cycle ${P.gpcOnset}` : `waits until cycle ${P.gpcOnset}`);

    // pixels per world unit at the diagram plane decides whether the small captions are readable
    const ppu = size.h / (2 * camera.position.distanceTo(controls.target) * Math.tan((camera.fov * Math.PI / 180) / 2));
    const want = lodOn === null ? ppu > 38 : lodOn ? ppu > 34 : ppu > 38;
    if (want !== lodOn) { lodOn = want; for (const l of detail) l.visible = want; }
    if (fly.on) {
      const k = 1 - Math.exp(-dt / 0.26);
      camera.position.lerp(fly.P, k); controls.target.lerp(fly.T, k);
      if (camera.position.distanceTo(fly.P) < 0.02) fly.on = false;
    }
    controls.update();
  }

  function updateLexicon(lex, act, buf, dt, view) {
    const { rows, cands, kind } = lex; if (!cands.length) return 0;
    const order = cands.map((u, j) => j).sort((a, b) => (act[cands[b]] - act[cands[a]]) || a - b);
    let best = 0, total = 0;
    const tops = [];
    for (let k = 0; k < NPOS; k++) tops.push(kind === 'orth' ? argmax(buf.letters, k * NLET, NLET) : argmax(buf.phonemes, k * NPH, NPH));
    order.forEach((j, rank) => {
      const row = rows[j], u = cands[j], a = act[u]; best = Math.max(best, a); total += a;
      row.y = damp(row.y, lex.rowY(rank), dt, 0.18); row.g.position.y = row.y;
      row.cells.forEach((cell, k) => {
        if (!cell.group.visible) return;
        const mine = kind === 'orth' ? model.orthLet[u * NPOS + k] : model.phonPh[u * NPOS + k];
        const [tl, tv] = tops[k], match = tl === mine;
        cell.set(Math.min(1, tv * 1.15), match ? cLex : cInh);
        cell.box.setStroke(tv > 0.02 ? mixCol(cLine, match ? cLex : cInh, 0.35 + tv) : cLine);
        cell.label.setColor(tv > 0.5 && match ? cBg : cText);
      });
      row.bar.scale.x = Math.max(0.001, a * 2.2); row.bar.material.color.copy(rank === 0 && a > 0.01 ? cLex : mixCol(cMuted, cLex, 0.55));
      row.val.setText(a > 0.0005 ? a.toFixed(2).replace(/^0/, '') : '0'); row.val.setColor(rank === 0 && a > 0.01 ? cText : cMuted);
      row.mark.material.opacity = view.selUnit && view.selUnit.type === kind && view.selUnit.id === u ? 1 : 0;
    });
    const sum = view.sums[kind];
    lex.mBar.scale.x = Math.max(0.001, Math.min(1, sum * (kind === 'orth' ? TABLE1.orthOrthInh : TABLE1.phonPhonInh) * 12) * 1.9);
    return best;
  }

  function updateGPC(view, dt) {
    const { t, cyc, buf, cur, opts, time, sim } = view, P = TABLE1, g = cur.gpc, on = opts.gpcRoute;
    const namedNow = sim.result.named && t >= sim.result.cycle, cutShort = namedNow && on && !(g && g.terminator);
    const avail = g ? g.letters.length + (g.terminator ? 1 : 0) : 0;
    // tray
    for (let p = 0; p < NPOS; p++) {
      const tile = gpc.tray[p], has = p < avail, isEnd = p === word.length;
      const ch = p < word.length ? word[p] : isEnd ? 'end' : '';
      tile.label.setText(ch); tile.label.setScale(ch === 'end' ? 0.5 : 1);
      const [, tv] = argmax(buf.letters, p * NLET, NLET);
      tile.set(has ? tv : 0, cVisual);
      tile.label.setOpacity(!ch ? 0 : has ? 1 : 0.22);
      tile.box.setStroke(has ? cVisual : cLine);
      const s = damp(tile.group.scale.x, has ? 1 : 0.9, dt, 0.1); tile.group.scale.setScalar(s);
      tile.group.visible = p <= word.length;
    }
    // countdown to the next letter
    const done = (g && g.terminator) || !on;
    const nextIdx = Math.min(avail, NPOS - 1), prog = t < P.gpcOnset ? t / P.gpcOnset : ((t - P.gpcOnset) % P.gpcInterval) / P.gpcInterval;
    gpc.cd.visible = gpc.cdBg.visible = !done && !cutShort && t >= 1;
    gpc.cdBg.position.set(gX(nextIdx) - 0.56, gpc.cdY, 0.01); gpc.cd.position.set(gX(nextIdx) - 0.56, gpc.cdY, 0.014); gpc.cd.scale.x = Math.max(0.001, prog * 1.12);
    gpc.clock.setText(!on ? 'route switched off' : cutShort ? `stopped at cycle ${sim.result.cycle} · ${g ? g.letters.length : 0} of ${word.length} letters seen` : done ? 'whole string translated' : t < P.gpcOnset ? `first letter at cycle ${P.gpcOnset} · ${Math.max(0, Math.ceil(P.gpcOnset - t))} to go` : `next letter in ${P.gpcInterval - ((cyc - P.gpcOnset) % P.gpcInterval)} cycles`);
    gpc.clock.setColor(!on ? cMuted : cutShort ? cOk : cGpc);
    if (cutShort && avail <= Math.min(word.length, NPOS - 1)) {
      const a = gX(avail), b = gX(Math.min(word.length, NPOS - 1));
      gpc.unseen.setText(avail < word.length ? 'never reached: the word was named first' : 'end not reached: named first'); const hw = gpc.unseen.width() / 2; gpc.unseen.position.x = Math.min(Math.max((a + b) / 2, a - 0.56 + hw), 3.5 - hw);
      gpc.unseenBar.visible = true; gpc.unseenBar.position.set((a + b) / 2, 0.68, 0.01); gpc.unseenBar.scale.set(b - a + 1.0, 0.06, 1);
    } else { gpc.unseen.setText(''); gpc.unseenBar.visible = false; }

    // parse (changes only when the route receives a letter, so rebuild text only then)
    const key = g ? g.letters + '|' + g.terminator + '|' + g.graphemes.map(x => x.rule).join(',') + '|' + g.slots.map(s => s.sym).join('') : 'none';
    if (key !== lastGpcKey) {
      lastGpcKey = key;
      const used = {};
      for (let i = 0; i < NPOS; i++) {
        const gr = g && g.graphemes[i], br = gpc.brackets[i], rl = gpc.ruleL[i], tl = gpc.tierL[i], cn = gpc.conn[i];
        if (!gr) { br.visible = false; rl.setText(''); tl.setText(''); cn.visible = false; continue; }
        const rule = gr.rule != null ? model.rules[gr.rule] : null, tier = rule ? rule.type : null, colr = col(tier ? RULE_COL[tier] : C.faint);
        const xs = gr.lit.map(gX), x0 = Math.min(...xs), x1 = Math.max(...xs), xc = (x0 + x1) / 2;
        br.visible = true; br.position.x = xc; br.scale.set(x1 - x0 + 1.0, 0.1, 1); br.material.color.copy(colr);
        const lettersTxt = gr.lit.map(p => g.letters[p]).join(gr.lit.length > 1 && gr.lit[gr.lit.length - 1] - gr.lit[0] >= gr.lit.length ? '·' : '');
        const outTxt = gr.out ? '/' + ipaStr(gr.out) + '/' : 'silent';
        rl.setText(rule ? `${lettersTxt} → ${gr.out ? ipaStr(gr.out) : 'silent'}` : `${lettersTxt} → ?`); rl.position.x = xc; rl.setColor(colr);
        tl.setText(rule ? TIER_SHORT[tier] + (rule.pos === 'e' ? ', final' : rule.pos === 'b' ? ', initial' : '') : 'no rule'); tl.position.x = xc; tl.setColor(colr);
        if (tier) (used[tier] ||= []).push(`${lettersTxt} → ${outTxt}`);
        const j = g.slots.findIndex(s => s.g === i);
        cn.visible = j >= 0;
        if (j >= 0) { const a = cn.geometry.attributes.position; a.setXYZ(0, xc, gpc.tierY - 0.2, 0.01); a.setXYZ(1, gX(j), gpc.outY + 0.69, 0.01); a.needsUpdate = true; cn.material.color.copy(colr); }
      }
      for (let j = 0; j < NPOS; j++) {
        const s = g && g.slots[j], tile = gpc.out[j];
        tile.group.visible = !!s; gpc.outVal[j].setText('');
        if (!s) continue;
        tile.label.setText(s.blank ? 'end' : ipa(s.sym)); tile.label.setScale(s.blank ? 0.6 : 1);
        const rule = s.g >= 0 && g.graphemes[s.g] && g.graphemes[s.g].rule != null ? model.rules[g.graphemes[s.g].rule] : null;
        tile.tier = rule ? rule.type : null;
      }
      gpc.ladder.forEach(({ tier, name, label }) => {
        const enabled = opts.rules[tier], u = used[tier];
        name.setText(label + (enabled ? '' : ' (off)')); name.setColor(!enabled ? cFaint : u ? col(RULE_COL[tier]) : cMuted);
      });
      const outFx = g ? g.slots.filter(s => s.outRule != null) : [];
      gpc.outRule.setText('then output rules' + (opts.rules.out ? '' : ' (off)')); gpc.outRule.setColor(!opts.rules.out ? cFaint : outFx.length ? col(RULE_COL.out) : cMuted);
      gpc.outRuleEx.setText(outFx.length ? `/${ipa(outFx[0].fromSym)}/ → /${ipa(outFx[0].sym)}/` : '');
    }
    for (let j = 0; j < NPOS; j++) {
      const s = g && g.slots[j], tile = gpc.out[j]; if (!s) continue;
      const a = on ? s.act : 0;
      tile.set(a, tile.tier === 'body' ? cExt : cGpc); tile.box.setStroke(on ? (tile.tier === 'body' ? cExt : cGpc) : cLine);
      gpc.outVal[j].setText(on ? '+' + (P.gpcExc * s.act).toFixed(3).replace(/^0/, '') : 'off');
    }
    // body–rime indicator
    const body = opts.rules.body; lastBody = body;
    gpc.lamp.material.color.copy(body ? cExt : cFaint); gpc.halo.material.opacity = body ? 0.5 + 0.4 * Math.sin(time * 3.2) : 0; gpc.halo.scale.setScalar(body ? 1 + 0.12 * Math.sin(time * 3.2) : 1);
    gpc.bodyL.setText(body ? 'BODY–RIME · ON' : 'BODY–RIME · OFF'); gpc.bodyL.setColor(body ? cExt : cMuted);
    gpc.bodyS.setText(body ? 'DRC 1.2 extension, not in 2001' : 'off, as in the 2001 model');
    // re-parse notice
    let rp = null; for (const r of run.reparses) if (r.t <= cyc) rp = r;
    const age = rp ? t - rp.t : 99;
    if (rp && age < 14) {
      gpc.reparse.setText(`RE-PARSE  /${ipa(rp.from)}/ → /${ipa(rp.to)}/`); gpc.reparse.setOpacity(Math.min(1, (14 - age) / 4));
      gpc.reparseS.setText(`old phoneme ${rp.pos + 1} stays active, competes`); gpc.reparseS.setOpacity(Math.min(1, (14 - age) / 4));
    } else { gpc.reparse.setOpacity(0); gpc.reparseS.setOpacity(0); }
  }

  // ---- camera ----------------------------------------------------------------------------------------
  let insets = { left: 0, right: 0, top: 0, bottom: 0 }, size = { w: 1, h: 1 };
  function bounds(id) {
    if (id && comps[id]) { const c = comps[id]; return [c.left - 0.8, c.right + 0.8, c.bottom - 0.8, c.top + 0.8]; }
    let b = [1e9, -1e9, 1e9, -1e9];
    for (const c of Object.values(comps)) b = [Math.min(b[0], c.left), Math.max(b[1], c.right), Math.min(b[2], c.bottom), Math.max(b[3], c.top)];
    for (const G of Object.values(groups)) b = [Math.min(b[0], G.x0), Math.max(b[1], G.x1), Math.min(b[2], G.y0), Math.max(b[3], G.y1)];
    return [b[0] - 0.4, b[1] + 0.4, b[2] - 0.4, b[3] + 0.4];
  }
  function goal(id) {
    const [x0, x1, y0, y1] = bounds(id), W = size.w, H = size.h;
    const fw = Math.max(200, W - insets.left - insets.right), fh = Math.max(200, H - insets.top - insets.bottom);
    const tan = Math.tan((camera.fov * Math.PI / 180) / 2);
    const d = Math.max(((y1 - y0) / 2) / tan * (H / fh), ((x1 - x0) / 2) / (tan * camera.aspect) * (W / fw)) * 1.03;
    const T = new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, 0);
    return { T, P: T.clone().add(new THREE.Vector3(0, 0, 1).multiplyScalar(d)) };
  }
  function focus(id, instant = false) {
    const g = goal(id); selected = id || null;
    if (instant) { camera.position.copy(g.P); controls.target.copy(g.T); fly.on = false; } else { fly.T.copy(g.T); fly.P.copy(g.P); fly.on = true; }
  }
  function resize(w, h, ins) {
    size = { w, h }; insets = ins;
    renderer.setSize(w, h); camera.aspect = w / h;
    const cx = ins.left + (w - ins.left - ins.right) / 2, cy = ins.top + (h - ins.top - ins.bottom) / 2;
    camera.setViewOffset(w, h, Math.round(w / 2 - cx), Math.round(h / 2 - cy), w, h);
    camera.updateProjectionMatrix();
  }
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  function pick(clientX, clientY) {
    const r = renderer.domElement.getBoundingClientRect();
    mouse.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    const hs = ray.intersectObjects(hits, false).filter(h => { let o = h.object; while (o) { if (o.visible === false) return false; o = o.parent; } return true; });
    const u = hs.find(h => h.object.userData.unit), p = hs.find(h => h.object.userData.pipe), c = hs.find(h => h.object.userData.component), gh = hs.find(h => h.object.userData.group);
    return { unit: u ? u.object.userData.unit : null, pipe: p ? p.object.userData.pipe : null, component: c ? c.object.userData.component : null, group: gh ? gh.object.userData.group : null };
  }
  // resolve a picked unit to the model unit it currently shows
  function resolve(u) {
    if (!u) return null;
    if (u.type === 'letter') return { type: 'letter', p: u.p, id: letters[u.p].top[u.rank] };
    if (u.type === 'phoneme') return { type: 'phoneme', p: u.p, id: phm[u.p].top[u.rank] };
    if (u.type === 'orth') return orthLex.rows[u.row].unit < 0 ? null : { type: 'orth', id: orthLex.rows[u.row].unit };
    if (u.type === 'phon') return phonLex.rows[u.row].unit < 0 ? null : { type: 'phon', id: phonLex.rows[u.row].unit };
    return { ...u };
  }
  const render = () => renderer.render(scene, camera);
  return { renderer, scene, camera, controls, comps, pipes, setRun, update, render, resize, focus, pick, resolve, isFlying: () => fly.on, bodyOn: () => !!(run && lastBody), getSelected: () => selected, setHover: id => { hovered = id; } };
}
