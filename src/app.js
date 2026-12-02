// DRC Reading Lab — playback, timeline, inspector and interaction. The 3D drawing is in stage.js.
// Every value shown is read from the engine's recorded frames (src/drc.js); nothing is scripted.
import { TABLE1, RULE_CATEGORIES, NPOS, NLET, NFEAT } from './drc.js';
import { model, NPH, BLANK_PH, ipa, ipaStr, letterSym, phonSym, RULE_COL, TIER_NAME, POS_NAME, argmax } from './common.js';
import { createStage, GROUPS } from './stage.js';
import { refreshLabels } from './ui3d.js';

const EXAMPLES = [
  ['pint', 'irregular'], ['mint', 'regular'], ['chef', 're-parse'], ['yacht', 'irregular'],
  ['starn', 'nonword'], ['brane', 'sounds real'], ['slint', 'nonword'], ['strap', 'worked example'],
];
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
const f2 = a => a.toFixed(2), f3 = a => a.toFixed(3);

const state = {
  word: '', sim: null, frames: [], N: 0, t: 0, playing: false, duration: 10, slow: false, guided: false,
  mode: 'play', stepSize: 'key',      // 'play' = continuous playback; 'step' = advance only on a key press
  opts: { lexicalRoute: true, gpcRoute: true, rules: Object.fromEntries(RULE_CATEGORIES.map(c => [c.id, c.default])), params: { criterion: 0.43 } },
  run: null, cls: null, events: [], sel: { component: null, unit: null }, stepAnim: null, waitAt: -1, passed: -1,
};
const stage = createStage($('scene'));

// Component descriptions (hover + inspector), from the paper
const INFO = {
  feat: { title: 'Visual feature units', src: 'pp. 213–215',
    role: 'Eight position-specific sets of 14 feature-present and 14 feature-absent units. The printed string is clamped here on cycle 1. Features only send activation forward: each excites the letters that have it (.005) and inhibits the letters that lack it (.15). An empty position turns on all its feature-absent units, which drives the blank letter.' },
  let: { title: 'Letter units', src: 'pp. 214–215',
    role: 'Eight sets of 27 units (26 letters + blank), shared by both routes. Each tile shows the strongest letter in that position; the small tiles below are its rivals, which share features with it and die away. Letters excite words that contain them in that position (.07), inhibit all other words (.435), and are read by the sublexical route.' },
  orth: { title: 'Orthographic input lexicon', src: 'pp. 214–216, Eqs. 6–7',
    role: 'One unit for every known spelling. The cells of each candidate show which letter positions currently excite it (amber) and which inhibit it (violet). Every unit also inhibits every other (.06), and each has a resting bias from its frequency, so common words rise faster. An active spelling excites its pronunciation (.20) and feeds its letters back (.30).' },
  phon: { title: 'Phonological output lexicon', src: 'pp. 214–216',
    role: 'One unit for every known pronunciation, linked one-to-one with its spelling. It starts rising one cycle after its spelling does and feeds activation back up (.20). It excites its phonemes in every position at once (.14). Its cells show which phoneme positions currently support it (amber, .04) or oppose it (violet, .16).' },
  gpc: { title: 'Sublexical conversion system (grapheme–phoneme rules)', src: 'pp. 216–217',
    role: 'The sublexical (in the paper, nonlexical or GPC) route. It works serially: the first letter becomes available on cycle 10, and one more every 17 cycles. Each time, the letters so far are re-parsed into graphemes by trying rules in a fixed order (multi-letter, context-sensitive, two-letter, x, single-letter), then output rules adjust the phoneme string. Every phoneme is excited by .055 × the mean activation of its letters on every cycle.' },
  phm: { title: 'Phoneme system', src: 'pp. 214–218',
    role: 'Where the two routes meet, drawn in the mix of their two colours. Eight sets of phoneme units plus a blank. Each bucket shows the strongest phoneme in that position filling toward the criterion line; its colour shows which route is feeding it (amber lexical, rose GPC). When the routes disagree, the rival phoneme appears beside it and the two inhibit each other (.15). The two routes add up in the same units: this is not a horse race.' },
  speech: { title: 'Speech (naming)', src: 'pp. 217–218',
    role: 'After every cycle the phoneme sets are scanned left to right. The string is named when the first set won by the blank has it above the criterion and the winner of every earlier set is above the criterion too. The naming latency is that cycle number.' },
  sem: { title: 'Semantic system', src: 'p. 217',
    role: 'Dual-route theory has a third way to read a word aloud: from its spelling to its meaning, and from its meaning to its pronunciation (the lexical semantic route). Coltheart et al. include it in their diagram of DRC but did not build it in the 2001 model. It is dashed here for the same reason: part of the theory, but nothing in this simulation ever activates it.' },
};
const EVENT_FOCUS = { visual: 'let', lex: 'orth', gpc: 'gpc', ext: 'gpc', conflict: 'phm', crit: 'phm', named: null };

// ------------------------------------------------------------------------------------------
// Simulation + everything derived from it

function simulate(word) {
  state.word = word;
  state.sim = model.simulate(word, { ...state.opts, params: { ...state.opts.params } });
  state.frames = state.sim.frames; state.N = state.frames.length;
  state.cls = model.classify(word);
  state.run = derive(state.sim);
  state.events = state.run.events;
  state.t = 0; state.waitAt = -1; state.passed = -1; state.stepAnim = null;
  stage.setRun(state.run, word);
  renderStatic(); drawTimelineBase(); renderInspector();
  const c = state.cls, r = state.sim.result;
  $('stimLine').innerHTML = (c.lexical ? `<b style="color:${c.regular ? 'var(--ok)' : 'var(--lexical)'}">${c.regular ? 'Regular word' : 'Irregular word'}</b> · stored as /${c.prons.map(ipaStr).join('/, /')}/ · rules alone give /${ipaStr(c.gpc)}/`
    : `<b style="color:var(--gpc)">${c.pseudohomophone ? 'Pseudohomophone' : 'Nonword'}</b> (not in the lexicon)${c.pseudohomophone ? ' · sounds like ' + esc(c.homophoneOf.join(', ').toUpperCase()) : ''} · rules give /${ipaStr(c.gpc)}/`)
    + ` · ${r.named ? `named /${ipaStr(r.pronunciation)}/ in <b>${r.cycle}</b> cycles` : 'no response'}`;
}

const zero = { letters: new Float32Array(NPOS * NLET), orth: new Float32Array(model.W), phon: new Float32Array(model.U), phonemes: new Float32Array(NPOS * NPH), lexIn: new Float32Array(NPOS * NPH), gpcIn: new Float32Array(NPOS * NPH), gpc: null, t: 0 };
const frameAt = k => (k <= 0 ? zero : state.frames[Math.min(k, state.N) - 1]);
const visScale = (s, ref) => (s > 1e-6 ? Math.min(1, 0.3 + 0.7 * Math.sqrt(s / ref)) : 0);

function derive(sim) {
  const F = sim.frames, N = F.length, w = sim.input, o = sim.options, P = o.params, len = Math.max(1, w.length);
  const mk = () => new Float32Array(N + 1);
  const sig = { FLe: mk(), FLi: mk(), LOe: mk(), LOi: mk(), OLe: mk(), LG: mk(), PPh: mk(), PhPe: mk(), PhPi: mk(), GPh: mk() };
  const sigOP = mk(), orthSum = mk(), phonSum = mk(), mLet = mk(), mOrth = mk(), mPhon = mk(), mPhm = mk(), mGpc = mk();
  const peakO = new Float32Array(model.W), peakP = new Float32Array(model.U);
  const onsets = { let: { input: 2, active: 0 }, orth: { input: o.lexicalRoute ? 3 : 0, active: 0 }, phon: { input: 0, active: 0 }, phm: { input: 0, active: 0 }, gpc: { input: o.gpcRoute ? P.gpcOnset : 0, active: o.gpcRoute ? P.gpcOnset : 0, note: o.gpcRoute ? `waits until cycle ${P.gpcOnset}` : 'switched off' } };
  for (let c = 1; c <= N; c++) {
    const f = F[c - 1];
    let ls = 0, lm = 0; for (let p = 0; p < NPOS; p++) { const [, v] = argmax(f.letters, p * NLET, NLET); ls += v; if (p < len) lm += v / len; }
    let os = 0, om = 0; for (let i = 0; i < model.W; i++) { const a = f.orth[i]; os += a; if (a > om) om = a; if (a > peakO[i]) peakO[i] = a; }
    let ps = 0, pm = 0; for (let i = 0; i < model.U; i++) { const a = f.phon[i]; ps += a; if (a > pm) pm = a; if (a > peakP[i]) peakP[i] = a; }
    let hs = 0, hm = 0, hn = 0; for (let p = 0; p < NPOS; p++) { const [, v] = argmax(f.phonemes, p * NPH, NPH); hs += v; if (v > 0.004) { hm += v; hn++; } }
    orthSum[c] = os; phonSum[c] = ps; mLet[c] = lm; mOrth[c] = om; mPhon[c] = pm; mPhm[c] = hn ? hm / hn : 0;
    sig.FLe[c] = sig.FLi[c] = 0.8;
    sig.LOe[c] = sig.LOi[c] = o.lexicalRoute ? visScale(ls, len + 2) : 0;
    sig.OLe[c] = visScale(os, 1); sigOP[c] = visScale(os, 1);
    sig.PPh[c] = o.lexicalRoute ? visScale(ps, 1) : 0;
    sig.PhPe[c] = sig.PhPi[c] = visScale(hs, len + 1);
    const g = f.gpc;
    if (g && o.gpcRoute) { const n = g.letters.length + (g.terminator ? 1 : 0); mGpc[c] = n; sig.LG[c] = 0.5 + 0.5 * Math.min(1, lm); sig.GPh[c] = visScale(g.slots.reduce((x, s) => x + s.act, 0), Math.max(1, g.slots.length)); }
    if (!onsets.let.active && lm > 1e-3) onsets.let.active = c;
    if (!onsets.orth.active && om > 1e-4) onsets.orth.active = c;
    if (!onsets.phon.input && os > 0) onsets.phon.input = c + 1;
    if (!onsets.phon.active && pm > 1e-4) onsets.phon.active = c;
    if (!onsets.phm.input && ((ps > 0 && o.lexicalRoute) || (g && o.gpcRoute))) onsets.phm.input = g && o.gpcRoute && !(ps > 0 && o.lexicalRoute) ? c : c + 1;
    if (!onsets.phm.active && hs > 1e-4) onsets.phm.active = c;
  }
  // candidates: the units that become most active in this run, topped up with the closest neighbours
  const byPeak = (peak, n) => { const idx = []; for (let i = 0; i < n; i++) if (peak[i] > 0.002) idx.push(i); return idx.sort((a, b) => peak[b] - peak[a]); };
  let co = byPeak(peakO, model.W).slice(0, 5);
  const target = model.orthIndex.get(w);
  if (target !== undefined && !co.includes(target)) { co = [target, ...co].slice(0, 5); }
  if (co.length < 5) {
    const score = []; for (let i = 0; i < model.W; i++) { if (co.includes(i)) continue; let m = 0; for (let p = 0; p < NPOS; p++) if (model.orthLet[i * NPOS + p] === sim.inputLetters[p]) m++; score.push([m + model.orthLogF[i] * 0.5, i]); }
    score.sort((a, b) => b[0] - a[0]); for (const [, i] of score) { if (co.length >= 5) break; co.push(i); }
  }
  let cp = []; for (const wd of co) for (const u of model.o2p[wd]) if (!cp.includes(u) && cp.length < 5) cp.push(u);
  for (const u of byPeak(peakP, model.U)) { if (cp.length >= 5) break; if (!cp.includes(u)) cp.push(u); }
  const { events, reparses } = deriveEvents(sim, onsets);
  // playback warp: early cycles are stretched so the cascade can be seen step by step
  const cum = new Float32Array(N + 1); let tot = 0;
  for (let c = 0; c < N; c++) { tot += 1 + 5 * Math.exp(-c / 4.5); cum[c + 1] = tot; }
  for (let c = 0; c <= N; c++) cum[c] /= tot || 1;
  return { sig, sigOP, orthSum, phonSum, metrics: { let: mLet, orth: mOrth, phon: mPhon, phm: mPhm, gpc: mGpc }, onsets, cands: { orth: co, phon: cp }, events, reparses, cum };
}

function deriveEvents(sim, onsets) {
  const ev = [], reparses = [], F = sim.frames, w = sim.input, crit = sim.options.params.criterion;
  const push = (t, kind, text, key = false, focus) => ev.push({ t, kind, text, key, focus: focus === undefined ? EVENT_FOCUS[kind] : focus });
  push(1, 'visual', `“${w}” is clamped onto the visual feature units.`, true, 'feat');
  push(2, 'visual', 'One cycle later the features reach the letter units. The right letter in each position starts to rise; look-alike rivals rise briefly, then lose.', true, 'let');
  if (sim.options.lexicalRoute) push(3, 'lex', 'Letters now reach the orthographic input lexicon. Nothing waits for letters to finish: the cascade has begun. Words are still held down by inhibition and their frequency bias.', true, 'orth');
  let lastO = -1, lastP = -1, nO = 0, nP = 0, lastGpc = null, firstCrit = true, firstConflict = true;
  const conflictSeen = new Set(), critSeen = new Set();
  const finalNaming = F.length ? model.checkNaming(F[F.length - 1].phonemes, 0) : { set: -1 };
  const lastSet = sim.result.named ? sim.result.pronunciation.length : Math.max(0, finalNaming.set);
  for (const f of F) {
    const [o, ov] = argmax(f.orth, 0, model.W);
    if (f.t === onsets.orth.active && ov > 0) { push(f.t, 'lex', `The orthographic input lexicon first responds: ${model.orthWords[o].toUpperCase()} becomes active while the letters are still rising.`, true, 'orth'); lastO = o; }
    else if (ov > 0.08 && o !== lastO && nO < 4) { push(f.t, 'lex', `Orthographic input lexicon: ${model.orthWords[o].toUpperCase()} takes the lead (${ov.toFixed(2)}).`); lastO = o; nO++; }
    const [u, uv] = argmax(f.phon, 0, model.U);
    if (f.t === onsets.phon.active && uv > 0) { push(f.t, 'lex', `One step further down the lexical route: the pronunciation /${ipaStr(model.phonForms[u])}/ starts to rise, and begins feeding back to its spelling.`, true, 'phon'); lastP = u; }
    else if (uv > 0.08 && u !== lastP && nP < 4) { push(f.t, 'lex', `Phonological output lexicon: /${ipaStr(model.phonForms[u])}/ takes the lead (${uv.toFixed(2)}).`, false, 'phon'); lastP = u; nP++; }
    const g = f.gpc;
    if (g && sim.options.gpcRoute && (!lastGpc || g.letters.length !== lastGpc.letters.length || g.terminator !== lastGpc.terminator)) {
      const ph = g.slots.filter(s => !s.blank).map(s => ipa(s.sym)).join('');
      if (!lastGpc) push(f.t, 'gpc', `The sublexical route starts: it takes the first letter, “${g.letters}”, and sends /${ph}/ to the phoneme system.`, true);
      else if (g.terminator) push(f.t, 'gpc', `Sublexical route reaches the end of the string: “${g.letters}” → /${ph}/, plus the blank that marks the end of the word.`, true);
      else push(f.t, 'gpc', `Sublexical route takes letter ${g.letters.length}: “${g.letters}” → /${ph}/.`, true);
      if (lastGpc) {
        const nPrev = lastGpc.slots.filter(s => !s.blank).length;
        for (let i = 0; i < Math.min(g.slots.length, nPrev); i++) {
          const a = lastGpc.slots[i], b = g.slots[i];
          if (!b.blank && a.sym !== b.sym) {
            const rule = b.g >= 0 && g.graphemes[b.g].rule != null ? model.rules[g.graphemes[b.g].rule] : null;
            reparses.push({ t: f.t, pos: i, from: a.sym, to: b.sym });
            push(f.t, rule && rule.type === 'body' ? 'ext' : 'gpc', `Re-parse: with the new letter, phoneme ${i + 1} changes from /${ipa(a.sym)}/ to /${ipa(b.sym)}/${rule ? ` (${TIER_NAME[rule.type]} rule)` : ''}. The earlier phoneme is already active, so it now competes.`, true);
            break;
          }
        }
      }
      lastGpc = g;
    }
    for (let p = 0; p < NPOS; p++) {
      if (conflictSeen.has(p)) continue;
      const [lb, lv] = argmax(f.lexIn, p * NPH, NPH), [gb, gv] = argmax(f.gpcIn, p * NPH, NPH);
      if (lv > 0.002 && gv > 0.002 && lb !== gb) { conflictSeen.add(p); push(f.t, 'conflict', `The routes disagree in phoneme set ${p + 1}: the lexical route sends /${phonSym(lb)}/, the sublexical route sends /${phonSym(gb)}/. The two phonemes inhibit each other.`, firstConflict); firstConflict = false; }
    }
    for (let p = 0; p <= lastSet; p++) {
      if (critSeen.has(p)) continue;
      const [b, v] = argmax(f.phonemes, p * NPH, NPH);
      if (v > crit) { critSeen.add(p); push(f.t, 'crit', `Phoneme set ${p + 1}: ${b === BLANK_PH ? 'the blank (end of word)' : '/' + phonSym(b) + '/'} passes the criterion (${crit}).`, firstCrit); firstCrit = false; }
    }
  }
  if (sim.result.named) {
    const lg = F.length ? F[F.length - 1].gpc : null, short = sim.options.gpcRoute && !(lg && lg.terminator);
    const seen = lg ? lg.letters.length : 0;
    push(sim.result.cycle, 'named', `Every set up to the blank is above the criterion: named /${ipaStr(sim.result.pronunciation)}/ after ${sim.result.cycle} cycles.`
      + (short ? ` The sublexical route stops here too: it had received only ${seen} of ${w.length} letters${seen < w.length ? ` and never saw “${w.slice(seen)}”` : ''}. One letter every 17 cycles is too slow to keep up with the lexical route on a known word.` : ''), true, null);
  }
  else push(sim.result.cycle, 'named', `No response within ${sim.result.cycle} cycles.`, true, null);
  const order = { visual: 0, lex: 1, gpc: 2, ext: 2, conflict: 3, crit: 4, named: 5 };
  ev.sort((a, b) => a.t - b.t || order[a.kind] - order[b.kind]);
  return { events: ev, reparses };
}

// ------------------------------------------------------------------------------------------
// Playback clock (warped: early cycles slow, later cycles fast)

function secOf(t) { const c = Math.min(state.N - 1, Math.max(0, Math.floor(t))), cum = state.run.cum; return state.duration * (cum[c] + (cum[c + 1] - cum[c]) * (t - c)); }
function cycleOf(sec) {
  const cum = state.run.cum, x = Math.min(1, Math.max(0, sec / state.duration)); let lo = 0, hi = state.N;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= x) lo = m; else hi = m; }
  const d = cum[lo + 1] - cum[lo]; return lo + (d > 0 ? (x - cum[lo]) / d : 0);
}
function cyclesPerSecond(t) { const c = Math.min(state.N - 1, Math.max(0, Math.floor(t))), d = state.run.cum[c + 1] - state.run.cum[c]; return (d > 0 ? 1 / (state.duration * d) : 99) * (state.slow ? 0.25 : 1); }

function setPlaying(on) {
  if (state.mode === 'step') { state.playing = false; return; }
  state.playing = on; if (on) { state.stepAnim = null; state.waitAt = -1; $('capGo').hidden = true; }
  $('playIcon').innerHTML = on ? '<path d="M3 2h4v12H3zm6 0h4v12H9z"/>' : '<path d="M4 2l10 6-10 6z"/>';
  $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
}
// Stepping never blocks: a press only moves the goal, and the display chases it. Pressing again mid-move
// simply moves the goal further, so keys can be tapped or held as fast as you like.
function stepTo(target) {
  setPlaying(false); target = Math.min(state.N, Math.max(0, target));
  const span = Math.abs(target - state.t);
  state.stepAnim = { to: target, tau: span <= 2 ? 0.07 : Math.min(0.3, 0.07 + 0.011 * span) };
}
const stepBase = () => (state.stepAnim ? state.stepAnim.to : state.t);     // where we are heading, not where we are
// Key-press mode: where one press takes you (a key moment, a fixed number of cycles, or the next GPC letter)
function stepTarget(dir, t = state.t) {
  const N = state.N, s = state.stepSize, eps = 1e-6;
  if (s === 'key' || s === 'gpc') {
    let marks = s === 'key' ? state.events.filter(e => e.key).map(e => e.t) : [];
    if (s === 'gpc' && state.opts.gpcRoute) for (let c = TABLE1.gpcOnset; c < N; c += TABLE1.gpcInterval) marks.push(c);
    marks = [...new Set([0, ...marks, N])].sort((a, b) => a - b);
    const hit = dir > 0 ? marks.find(m => m > t + eps) : [...marks].reverse().find(m => m < t - eps);
    return hit === undefined ? (dir > 0 ? N : 0) : hit;
  }
  const n = +s; return dir > 0 ? Math.min(N, (Math.floor(t / n + eps) + 1) * n) : Math.max(0, (Math.ceil(t / n - eps) - 1) * n);
}
function stepNext(dir, wrap = false) {
  const base = stepBase();
  if (dir > 0 && base >= state.N) { if (wrap && !state.stepAnim) { state.t = 0; lastCap = 0; } return; }   // at the end, a fresh press of Next starts over
  stepTo(stepTarget(dir, base));
}
function setMode(mode) {
  state.mode = mode; const step = mode === 'step';
  $('modePlay').setAttribute('aria-pressed', String(!step)); $('modeStep').setAttribute('aria-pressed', String(step));
  $('durWrap').hidden = step; $('stepWrap').hidden = !step;
  if (step) { if (state.guided) $('guided').click(); setPlaying(false); }
  $('guided').disabled = step; $('slow').disabled = step; $('guided').style.opacity = $('slow').style.opacity = step ? 0.4 : 1;
  $('capGo').hidden = !step; $('capGo').textContent = step ? 'Next ▸' : 'Continue';
  $('playIcon').innerHTML = step ? '<path d="M3 2l8 6-8 6zM12 2h2v12h-2z"/>' : '<path d="M4 2l10 6-10 6z"/>';
  $('play').setAttribute('aria-label', step ? 'Next step' : 'Play'); lastCap = 0;
}
function advance(dt) {
  if (state.stepAnim) {
    const a = state.stepAnim, d = a.to - state.t;
    if (Math.abs(d) < 0.004) { state.t = a.to; state.stepAnim = null; } else state.t += d * (1 - Math.exp(-dt / a.tau));
    return;
  }
  if (!state.playing || !state.N) return;
  const before = state.t;
  let t = cycleOf(secOf(state.t) + dt * (state.slow ? 0.25 : 1));
  if (state.guided) {
    const e = state.events.find(ev => ev.key && ev.t > before + 1e-6 && ev.t <= t && ev.t > state.passed);
    if (e) { t = e.t; state.passed = e.t; state.waitAt = e.t; setPlaying(false); state.waitAt = e.t; $('capGo').hidden = false; if (e.focus !== undefined) select(e.focus ? { component: e.focus } : { component: null }, true); }
  }
  if (t >= state.N) { t = state.N; setPlaying(false); if (state.guided) select({ component: null }, true); }
  state.t = t;
}

// ------------------------------------------------------------------------------------------
// Per-frame view handed to the stage

const buf = { letters: new Float32Array(NPOS * NLET), orth: new Float32Array(model.W), phon: new Float32Array(model.U), phonemes: new Float32Array(NPOS * NPH), lexIn: new Float32Array(NPOS * NPH), gpcIn: new Float32Array(NPOS * NPH) };
const view = { buf, sums: { orth: 0, phon: 0 } };
function lerpInto(out, a, b, f) { for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * f; }
function renderAt(t, time, dt) {
  const k = Math.min(state.N, Math.floor(t)), f = Math.min(1, t - k);
  const A = frameAt(k), B = frameAt(Math.min(k + 1, state.N));
  for (const key in buf) lerpInto(buf[key], A[key], B[key], f);
  const r = state.run;
  view.t = t; view.cyc = k; view.frac = f; view.cur = A; view.sim = state.sim; view.opts = state.opts; view.time = time; view.N = state.N;
  view.cps = state.playing ? cyclesPerSecond(t) : state.stepAnim ? Math.max(2, Math.abs(state.stepAnim.to - t) / state.stepAnim.tau) : 1;
  view.naming = model.checkNaming(buf.phonemes, state.opts.params.criterion);
  view.sums.orth = r.orthSum[k] + (r.orthSum[Math.min(k + 1, state.N)] - r.orthSum[k]) * f;
  view.sums.phon = r.phonSum[k] + (r.phonSum[Math.min(k + 1, state.N)] - r.phonSum[k]) * f;
  view.selUnit = state.sel.unit;
  stage.update(view, dt);
  updateDom(k, t);
}

// ------------------------------------------------------------------------------------------
// DOM: static parts for a run

function renderStatic() {
  $('cycleMax').textContent = state.N;
  const ol = $('moments'); ol.innerHTML = '';
  state.events.filter(e => e.key).forEach(e => {
    const li = document.createElement('li'); li.dataset.kind = e.kind; li.dataset.t = e.t;
    li.innerHTML = `<span class="c">${e.t}</span><span>${esc(e.text)}</span>`;
    li.addEventListener('click', () => stepTo(e.t));
    ol.appendChild(li);
  });
}

function stimulusHTML() {
  const c = state.cls, w = state.word, r = state.sim.result;
  let h = `<h2>Stimulus</h2><div class="big">${esc(w)}</div><dl class="kv">`;
  if (c.lexical) {
    h += `<dt>Type</dt><dd><span class="badge" style="color:${c.regular ? 'var(--ok)' : 'var(--lexical)'}">${c.regular ? 'regular word' : 'irregular word'}</span></dd>`;
    h += `<dt>Stored pronunciation</dt><dd>/${c.prons.map(ipaStr).join('/, /')}/</dd><dt>GPC rules alone give</dt><dd>/${ipaStr(c.gpc)}/</dd><dt>Frequency count</dt><dd>${c.freq.toLocaleString()}</dd>`;
  } else {
    h += `<dt>Type</dt><dd><span class="badge" style="color:var(--gpc)">${c.pseudohomophone ? 'pseudohomophone' : 'nonword'}</span></dd><dt>GPC rules alone give</dt><dd>/${ipaStr(c.gpc)}/</dd>`;
    if (c.pseudohomophone) h += `<dt>Sounds like</dt><dd>${esc(c.homophoneOf.join(', ').toUpperCase())}</dd>`;
  }
  h += `</dl><h2 style="margin-top:6px">Response</h2><div class="pron" id="pron">—</div><dl class="kv"><dt>Naming latency</dt><dd>${r.named ? r.cycle + ' cycles' : 'no response'}</dd><dt>Criterion</dt><dd>${state.opts.params.criterion}</dd></dl>`;
  return h;
}

// ------------------------------------------------------------------------------------------
// Inspector: whole model, a component, or a single unit

function select(sel, fly = false) {
  nudge(1400);
  const prev = state.sel;
  state.sel = { component: sel.component ?? (sel.unit ? componentOf(sel.unit) : null), unit: sel.unit || null };
  if (state.sel.component || state.sel.unit) openInspector(true, false);
  applyInsets();
  if (fly || prev.component !== state.sel.component) stage.focus(state.sel.component);
  renderInspector();
}
const componentOf = u => ({ letter: 'let', orth: 'orth', phon: 'phon', phoneme: 'phm', feat: 'feat', gpcLetter: 'gpc', gpcOut: 'gpc', body: 'gpc' }[u.type] || null);

function unitTitle(u) {
  if (u.type === 'orth') return `Word unit ${model.orthWords[u.id].toUpperCase()}`;
  if (u.type === 'phon') return `Pronunciation unit /${ipaStr(model.phonForms[u.id])}/`;
  if (u.type === 'letter') return `Letter unit “${letterSym(u.id)}”, position ${u.p + 1}`;
  if (u.type === 'phoneme') return `Phoneme unit /${phonSym(u.id)}/, set ${u.p + 1}`;
  return '';
}
function renderInspector() {
  const { component, unit } = state.sel, st = $('detailStatic');
  $('back').hidden = !component;
  $('momentsSec').hidden = !!component;
  if (unit && ['orth', 'phon', 'letter', 'phoneme'].includes(unit.type)) {
    st.innerHTML = `<h2>${esc(INFO[component].title)}</h2><h3>${esc(unitTitle(unit))}</h3><p>Activation over the whole run, and what is feeding this unit right now. Excitation pushes it up, inhibition pushes it down; the sum is its net input for the next cycle.</p><canvas id="spark" width="568" height="172"></canvas>`;
    drawSpark();
  } else if (component) {
    const m = INFO[component];
    st.innerHTML = `<h2>Component</h2><h3>${esc(m.title)}</h3><p>${esc(m.role)}</p><div class="src">Coltheart et al. (2001), ${m.src}</div>`;
  } else st.innerHTML = stimulusHTML();
  lastLive = -1;
}

function seriesOf(u) {
  const key = { orth: 'orth', phon: 'phon', letter: 'letters', phoneme: 'phonemes' }[u.type];
  const idx = u.type === 'letter' ? u.p * NLET + u.id : u.type === 'phoneme' ? u.p * NPH + u.id : u.id;
  return state.frames.map(f => f[key][idx]);
}
function drawSpark() {
  const cv = $('spark'); if (!cv || !cv.getContext || !state.sel.unit) return;
  const x = cv.getContext('2d'), W = cv.width, H = cv.height, s = seriesOf(state.sel.unit), N = Math.max(1, s.length);
  x.clearRect(0, 0, W, H);
  const X = c => 8 + (c / N) * (W - 16), Y = a => H - 22 - a * (H - 34);
  x.strokeStyle = 'rgba(140,160,220,0.18)'; x.lineWidth = 1; x.beginPath(); x.moveTo(8, Y(0)); x.lineTo(W - 8, Y(0)); x.moveTo(8, Y(1)); x.lineTo(W - 8, Y(1)); x.stroke();
  if (state.sel.unit.type === 'phoneme') { x.setLineDash([8, 6]); x.strokeStyle = 'rgba(109,252,159,0.7)'; x.beginPath(); x.moveTo(8, Y(state.opts.params.criterion)); x.lineTo(W - 8, Y(state.opts.params.criterion)); x.stroke(); x.setLineDash([]); }
  x.strokeStyle = state.sel.unit.type === 'letter' ? '#6fe3ff' : '#ffb547'; x.lineWidth = 3; x.beginPath(); x.moveTo(X(0), Y(0)); s.forEach((a, i) => x.lineTo(X(i + 1), Y(a))); x.stroke();
  x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.moveTo(X(state.t), 6); x.lineTo(X(state.t), H - 18); x.stroke();
  x.fillStyle = '#8b95b3'; x.font = '20px "JetBrains Mono", monospace'; x.fillText('cycle 0', 8, H - 2); x.textAlign = 'right'; x.fillText(String(N), W - 8, H - 2); x.textAlign = 'left';
}

// what feeds a unit on the coming cycle, computed from the current state with the Table 1 weights
function inputsOf(u, k) {
  const f = frameAt(k), P = TABLE1, o = state.opts, rows = [];
  const add = (label, v, kind) => rows.push({ label, v, kind });
  if (u.type === 'orth') {
    let exc = 0, inh = 0; for (let p = 0; p < NPOS; p++) { let s = 0; for (let l = 0; l < NLET; l++) s += f.letters[p * NLET + l]; const a = f.letters[p * NLET + model.orthLet[u.id * NPOS + p]]; exc += a; inh += s - a; }
    let fb = 0; for (const x of model.o2p[u.id]) fb += f.phon[x];
    add('Letters in the right positions', o.lexicalRoute ? P.letterOrthExc * exc : 0, 'exc'); add('Letters that do not match', o.lexicalRoute ? -P.letterOrthInh * inh : 0, 'inh');
    add('Feedback from its pronunciation', P.phonOrthExc * fb, 'exc'); add('Competition from other words', -P.orthOrthInh * (state.run.orthSum[k] - f.orth[u.id]), 'inh');
    add('Frequency bias (constant)', model.orthLogF[u.id] * P.frequencyScale, 'inh');
  } else if (u.type === 'phon') {
    let exc = 0, inh = 0; for (let p = 0; p < NPOS; p++) { let s = 0; for (let l = 0; l < NPH; l++) s += f.phonemes[p * NPH + l]; const a = f.phonemes[p * NPH + model.phonPh[u.id * NPOS + p]]; exc += a; inh += s - a; }
    let fo = 0; for (const x of model.p2o[u.id]) fo += f.orth[x];
    add('From its spelling (orthographic input lexicon)', P.orthPhonExc * fo, 'exc'); add('Phonemes that match (feedback)', P.phonemePhonExc * exc, 'exc'); add('Phonemes that do not match', -P.phonemePhonInh * inh, 'inh');
    add('Competition from other pronunciations', -P.phonPhonInh * (state.run.phonSum[k] - f.phon[u.id]), 'inh'); add('Frequency bias (constant)', model.phonLogF[u.id] * P.frequencyScale, 'inh');
  } else if (u.type === 'letter') {
    let match = 0; const fin = model.letterFeat[state.sim.inputLetters[u.p]], fl = model.letterFeat[u.id]; for (let i = 0; i < NFEAT; i++) if (fin[i] === fl[i]) match++;
    let fb = 0; for (let w = 0; w < model.W; w++) if (f.orth[w] > 0 && model.orthLet[w * NPOS + u.p] === u.id) fb += f.orth[w];
    add(`Features that fit (${match} of 14)`, k >= 1 ? P.featureLetterExc * match : 0, 'exc'); add(`Features that do not fit (${NFEAT - match})`, k >= 1 ? -P.featureLetterInh * (NFEAT - match) : 0, 'inh');
    add('Feedback from words containing it here', P.orthLetterExc * fb, 'exc');
  } else if (u.type === 'phoneme') {
    const nx = frameAt(Math.min(k + 1, state.N)), i = u.p * NPH + u.id; let s = 0; for (let l = 0; l < NPH; l++) s += f.phonemes[u.p * NPH + l];
    add('Lexical route (phonological output lexicon)', nx.lexIn[i], 'exc'); add('Sublexical route', nx.gpcIn[i], 'gpc'); add('Other phonemes in this set', -P.phonemePhonemeInh * (s - f.phonemes[i]), 'inh');
  }
  return rows;
}

let lastLive = -1;
function updateInspectorLive(k, now) {
  if (now - lastLive < 120) return; lastLive = now;
  const { component, unit } = state.sel, el = $('detailLive'), f = frameAt(k);
  let h = '';
  const bar = (name, a, color) => `<div class="rowbar"><span class="nm">${esc(name)}</span><span class="tr"><i style="width:${Math.min(100, a * 100).toFixed(1)}%;background:${color}"></i></span><span class="v">${f2(a)}</span></div>`;
  if (unit && ['orth', 'phon', 'letter', 'phoneme'].includes(unit.type)) {
    const rows = inputsOf(unit, k), net = rows.reduce((x, r) => x + r.v, 0), max = Math.max(0.02, ...rows.map(r => Math.abs(r.v)));
    const a = seriesOf(unit)[k - 1] || 0;
    h += `<h2>At cycle ${k}</h2>${bar('activation', a, unit.type === 'letter' ? 'var(--visual)' : 'var(--lexical)')}<h2 style="margin-top:6px">Input for the next cycle</h2>`;
    for (const r of rows) {
      const colr = r.kind === 'inh' ? 'var(--inhib)' : r.kind === 'gpc' ? 'var(--gpc)' : 'var(--lexical)', wdt = (Math.abs(r.v) / max * 50).toFixed(1);
      h += `<div class="inrow"><span>${esc(r.label)}</span><span class="v" style="color:${colr}">${r.v >= 0 ? '+' : '−'}${f3(Math.abs(r.v)).replace(/^0/, '')}</span><span class="tr"><i style="background:${colr};${r.v >= 0 ? 'left:50%' : 'right:50%'};width:${wdt}%"></i></span></div>`;
    }
    h += `<div class="inrow"><b>Net input</b><span class="v"><b>${net >= 0 ? '+' : '−'}${f3(Math.abs(net)).replace(/^0/, '')}</b></span></div><p class="note">${net >= 0 ? 'Positive: the unit moves up toward 1, by net × (1 − activation) × .2 per cycle.' : 'Negative: the unit is pushed down toward 0, by net × activation × .2 per cycle. A unit at 0 stays at 0.'}</p>`;
    drawSpark();
  } else if (component === 'let') {
    h += `<h2>At cycle ${k}</h2>`; for (let p = 0; p < Math.min(NPOS, state.word.length + 1); p++) { const [b, v] = argmax(buf.letters, p * NLET, NLET); h += bar(`pos ${p + 1}: ${letterSym(b)}`, v, 'var(--visual)'); }
  } else if (component === 'orth' || component === 'phon') {
    const list = state.run.cands[component], act = component === 'orth' ? buf.orth : buf.phon;
    h += `<h2>Candidates at cycle ${k}</h2>`; [...list].sort((a, b) => act[b] - act[a]).forEach(u => { h += bar(component === 'orth' ? model.orthWords[u].toUpperCase() : '/' + ipaStr(model.phonForms[u]) + '/', act[u], 'var(--lexical)'); });
    h += `<p class="note">Click a candidate in the diagram to see exactly what is exciting and inhibiting it.</p>`;
  } else if (component === 'gpc') {
    const g = f.gpc; h += `<h2>At cycle ${k}</h2>`;
    if (!state.opts.gpcRoute) h += `<p>The route is switched off (GPC excitation = 0).</p>`;
    else if (!g) h += `<p>Idle. The route receives its first letter on cycle ${TABLE1.gpcOnset}.</p>`;
    else {
      h += `<dl class="kv"><dt>Letters available</dt><dd>${esc(g.letters)}${g.terminator ? ' + end' : ''}</dd><dt>Assembled so far</dt><dd>/${g.slots.filter(s => !s.blank).map(s => ipa(s.sym)).join('')}/</dd></dl>`;
      g.graphemes.forEach(gr => {
        const rule = gr.rule != null ? model.rules[gr.rule] : null, ls = gr.lit.map(p => g.letters[p]).join('');
        h += `<div class="inrow"><span><b style="color:${rule ? RULE_COL[rule.type] : 'var(--muted)'}">${esc(ls)} → ${gr.out ? '/' + ipaStr(gr.out) + '/' : 'silent'}</b><br><span class="note">${rule ? `${TIER_NAME[rule.type]} rule · ${POS_NAME[rule.pos]} · pattern ${esc(rule.g)}` : 'no rule matched (tier switched off)'}</span></span><span class="v"></span></div>`;
      });
    }
  } else if (component === 'phm') {
    h += `<h2>At cycle ${k}</h2>`;
    for (let p = 0; p < NPOS; p++) { const [b, v] = argmax(buf.phonemes, p * NPH, NPH); if (v < 0.004) continue; const l = buf.lexIn[p * NPH + b], g = buf.gpcIn[p * NPH + b], s = l + g; h += bar(`set ${p + 1}: ${phonSym(b)}`, v, s > 0 ? `color-mix(in srgb, var(--gpc) ${(g / s * 100).toFixed(0)}%, var(--lexical))` : 'var(--muted)'); if (b === BLANK_PH) break; }
    h += `<p class="note">Bar colour = share of the current input coming from each route.</p>`;
  }
  el.innerHTML = h;
}

let lastCyc = -1, lastCap = null;
function updateDom(k, t) {
  $('cycleNum').textContent = k;
  const r = state.sim.result, named = r.named && t >= r.cycle, pron = $('pron');
  if (pron) { pron.className = 'pron' + (named ? ' named' : ''); pron.textContent = named ? `/${ipaStr(r.pronunciation)}/` : (k ? '…' : '—'); }
  let cur = null; for (const e of state.events) { if (e.t <= t + 1e-6) cur = e; else break; }
  if (cur !== lastCap) {
    lastCap = cur; const cap = $('caption');
    cap.dataset.kind = cur ? cur.kind : 'visual'; if (cur) $('capText').textContent = cur.text;
    else if (state.mode === 'step') $('capText').innerHTML = 'Press <kbd>Space</kbd> or <kbd>→</kbd> to take the first step, <kbd>←</kbd> to go back. Nothing moves until you press.';
    else $('capText').textContent = 'Press play. Hover anything to see what it does; click a component to zoom in, or a word, letter or phoneme to see what feeds it.';
  }
  $('capCyc').textContent = `cycle ${k}`;
  if (k !== lastCyc) {
    lastCyc = k;
    let now = null; document.querySelectorAll('#moments li').forEach(li => { const past = +li.dataset.t <= k; li.classList.toggle('past', past); li.classList.remove('now'); if (past) now = li; });
    if (now) now.classList.add('now');
  }
  updateInspectorLive(k, performance.now());
  drawTimeline(t);
}

// ------------------------------------------------------------------------------------------
// Cascade timeline (also the scrubber). X axis = playback time, so early cycles are visibly stretched.

const tl = $('tl'), tx = tl.getContext('2d'); let tlBase = null;
const TL_ROWS = [['let', 'Letters', '#6fe3ff'], ['orth', 'Orth. input lexicon', '#ffb547'], ['phon', 'Phon. output lexicon', '#ffb547'], ['gpc', 'Sublexical conversion', '#ff5aa0'], ['phm', 'Phoneme system', '#ff8774']];
const TLG = { l: 168, r: 12, t: 20, b: 4 };
function tlX(c, W) { const cum = state.run.cum, k = Math.min(state.N, Math.max(0, Math.floor(c))), n = Math.min(state.N, k + 1); return TLG.l + (cum[k] + (cum[n] - cum[k]) * (c - k)) * (W - TLG.l - TLG.r); }
function drawTimelineBase() {
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1), W = Math.max(300, Math.round((tl.clientWidth || 800) * dpr)), H = Math.max(120, Math.round((tl.clientHeight || 122) * dpr));
  tl.width = W; tl.height = H;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d'); tlBase = cv;
  const run = state.run, N = state.N, s = dpr, rowH = (H - (TLG.t + TLG.b) * s) / TL_ROWS.length;
  const X = c => { const v = tlX(c, W / s); return v * s; };
  x.font = `${11 * s}px "JetBrains Mono", monospace`; x.textBaseline = 'middle';
  // cycle ruler
  x.fillStyle = '#8b95b3'; x.textAlign = 'center';
  const ticks = [1, 2, 3, 4, 5, 7, 10, 15, 20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 140, 160, 180, 200, 250, 300, 400, 500].filter(c => c <= N);
  let lastPx = -99; for (const c of ticks) { const px = X(c); if (px - lastPx < 26 * s) continue; lastPx = px; x.fillText(String(c), px, 9 * s); x.fillStyle = 'rgba(140,160,220,0.12)'; x.fillRect(px, TLG.t * s, 1, H); x.fillStyle = '#8b95b3'; }
  x.textAlign = 'left'; x.fillText('cycle', 8 * s, 9 * s);
  TL_ROWS.forEach(([id, name, colr], i) => {
    const y = TLG.t * s + i * rowH, h = rowH - 5 * s, m = run.metrics[id];
    x.fillStyle = '#c5cce2'; x.font = `${12 * s}px "Noto Sans", sans-serif`; x.textAlign = 'left'; x.fillText(name, 8 * s, y + h / 2);
    x.fillStyle = 'rgba(255,255,255,0.04)'; x.fillRect(X(0), y, X(N) - X(0), h);
    if (id === 'gpc') {
      const w = state.word;
      for (let c = 1; c <= N; c++) if (m[c] > 0) { x.fillStyle = colr; x.globalAlpha = 0.18 + 0.5 * Math.min(1, m[c] / (w.length + 1)); x.fillRect(X(c - 1) , y, X(c) - X(c - 1) + 1, h); }
      x.globalAlpha = 1; x.font = `${12 * s}px "JetBrains Mono", monospace`; x.textAlign = 'left';
      for (let c = 1, prev = 0; c <= N; c++) { if (m[c] > prev) { const px = X(c); x.fillStyle = '#fff'; x.fillRect(px, y, 1.5 * s, h); x.fillText(m[c] <= w.length ? w[m[c] - 1] : 'end', px + 4 * s, y + h / 2); prev = m[c]; } }
    } else {
      for (let c = 1; c <= N; c++) { const a = m[c]; if (a <= 0) continue; x.fillStyle = colr; x.globalAlpha = Math.min(1, 0.1 + a * 0.95); x.fillRect(X(c - 1), y + h * (1 - Math.min(1, a)) , X(c) - X(c - 1) + 1, h * Math.min(1, a)); }
      x.globalAlpha = 1;
      const on = run.onsets[id];
      if (on && on.active) { const px = X(on.active); x.fillStyle = '#fff'; x.fillRect(px - s, y - 2 * s, 2 * s, h + 4 * s); x.font = `${10 * s}px "JetBrains Mono", monospace`; x.textAlign = 'left'; x.fillText(`active @${on.active}`, px + 5 * s, y + 7 * s); }
    }
  });
  if (state.sim.result.named) { const px = X(state.sim.result.cycle); x.fillStyle = '#6dfc9f'; x.fillRect(px - s, TLG.t * s - 4 * s, 2 * s, H); x.font = `${10 * s}px "JetBrains Mono", monospace`; x.textAlign = 'right'; x.fillText('named', px - 5 * s, H - 8 * s); }
}
function drawTimeline(t) {
  if (!tlBase) return; const W = tl.width, H = tl.height, s = W / (tl.clientWidth || W);
  tx.clearRect(0, 0, W, H); tx.drawImage(tlBase, 0, 0);
  const px = tlX(t, W / s) * s;
  tx.fillStyle = 'rgba(10,13,22,0.5)'; tx.fillRect(px, TLG.t * s, W - px, H);
  tx.fillStyle = '#fff'; tx.fillRect(px - s, 0, 2 * s, H); tx.beginPath(); tx.arc(px, 6 * s, 5 * s, 0, 7); tx.fill();
}
function tlScrub(e) {
  const r = tl.getBoundingClientRect(), x = (e.clientX - r.left - TLG.l) / (r.width - TLG.l - TLG.r);
  setPlaying(false); state.stepAnim = null; state.t = cycleOf(Math.min(1, Math.max(0, x)) * state.duration);
}
let tlDrag = false;
tl.addEventListener('pointerdown', e => { tlDrag = true; tl.setPointerCapture && tl.setPointerCapture(e.pointerId); tlScrub(e); });
tl.addEventListener('pointermove', e => { if (tlDrag) tlScrub(e); });
tl.addEventListener('pointerup', () => { tlDrag = false; });
tl.addEventListener('pointercancel', () => { tlDrag = false; });

// ------------------------------------------------------------------------------------------
// Controls

const setSwitch = (el, on) => el.setAttribute('aria-checked', String(on));
function rerun() { start(state.word); }
$('swLex').addEventListener('click', e => { state.opts.lexicalRoute = !state.opts.lexicalRoute; setSwitch(e.currentTarget, state.opts.lexicalRoute); rerun(); });
$('swGpc').addEventListener('click', e => { state.opts.gpcRoute = !state.opts.gpcRoute; setSwitch(e.currentTarget, state.opts.gpcRoute); rerun(); });
function toggleBody() {
  const on = !state.opts.rules.body; state.opts.rules.body = on; setSwitch($('swBody'), on);
  $('bodyBox').classList.toggle('on', on);
  $('bodyStatus').textContent = on ? 'On · DRC 1.2 extension, not part of the 2001 model' : 'Off · faithful to the 2001 rule set';
  rerun();
}
$('swBody').addEventListener('click', toggleBody);
const tierSwitch = {};
function toggleTier(id) { state.opts.rules[id] = !state.opts.rules[id]; if (tierSwitch[id]) setSwitch(tierSwitch[id], state.opts.rules[id]); rerun(); }
{
  const box = $('ruleToggles');
  for (const cat of RULE_CATEGORIES) {
    if (cat.id === 'body') continue;
    const n = (model.rulesByType[cat.id] || []).length;
    const row = document.createElement('div'); row.className = 'toggle';
    row.innerHTML = `<span class="lab"><span><i class="dot" style="background:${RULE_COL[cat.id]}"></i>${cat.label}</span><small>${n} rules</small></span>`;
    const sw = document.createElement('button'); sw.className = 'switch'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', 'true'); sw.setAttribute('aria-label', cat.label); sw.style.setProperty('--sw', RULE_COL[cat.id]);
    sw.addEventListener('click', () => toggleTier(cat.id));
    tierSwitch[cat.id] = sw; row.appendChild(sw); box.appendChild(row);
  }
}
for (const [id, v] of [['critFast', 0.43], ['critSlow', 0.70]]) {
  $(id).addEventListener('click', () => { state.opts.params.criterion = v; $('critFast').setAttribute('aria-pressed', String(v === 0.43)); $('critSlow').setAttribute('aria-pressed', String(v === 0.70)); rerun(); });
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
  $('dataNote').textContent = `Lexicons: ${model.W.toLocaleString()} spellings, ${model.U.toLocaleString()} pronunciations. The 2001 vocabulary (7,981 CELEX words) and GPC rules (Rastle & Coltheart, 1999b) were never released, so this uses the authors' later DRC 1.2 language files (Australian English) as stand-ins. Latencies land near the paper's but are not identical.`;
}
{
  const ex = $('examples');
  for (const [w, t] of EXAMPLES) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.innerHTML = `${w}<small>${t}</small>`;
    b.addEventListener('click', () => { $('word').value = w; start(w); });
    ex.appendChild(b);
  }
  $('readForm').addEventListener('submit', e => {
    e.preventDefault();
    const raw = $('word').value.trim().toLowerCase(), clean = raw.replace(/[^a-z]/g, ''), hint = $('inputHint');
    if (!clean) { hint.textContent = 'Type letters a–z (up to 8: the model has 8 letter positions).'; hint.className = 'hint warn'; hint.hidden = false; return; }
    hint.className = 'hint';
    hint.textContent = clean !== raw ? `Only letters a–z are used, so the model reads “${clean.slice(0, 8)}”.` : clean.length > 8 ? 'The model has 8 letter positions, so only the first 8 letters are read.' : ''; hint.hidden = !hint.textContent;
    $('word').blur(); start(clean.slice(0, 8));
  });
}
function start(w) {
  // answer the click at once, then run the model on the next frame so the page never appears to hang
  $('capText').textContent = `Running the model on “${w}”…`; lastCap = 0; setPlaying(false);
  requestAnimationFrame(() => { const keep = state.sel.component; simulate(w); if (state.sel.unit) select({ component: keep }); setPlaying(true); });
}

$('play').addEventListener('click', () => { if (state.mode === 'step') { stepNext(1, true); return; } if (!state.playing && state.t >= state.N) { state.t = 0; state.passed = -1; } setPlaying(!state.playing); });
$('capGo').addEventListener('click', () => (state.mode === 'step' ? stepNext(1, true) : setPlaying(true)));
$('restart').addEventListener('click', () => { state.stepAnim = null; state.t = 0; state.passed = -1; lastCap = 0; setPlaying(true); });
$('modePlay').addEventListener('click', () => setMode('play'));
$('modeStep').addEventListener('click', () => setMode('step'));
$('stepSize').addEventListener('change', e => { state.stepSize = e.target.value; e.target.blur(); });
$('stepBack').addEventListener('click', () => stepTo(Math.ceil(stepBase() - 1e-6) - 1));
$('stepFwd').addEventListener('click', () => stepTo(Math.floor(stepBase() + 1e-6) + 1));
$('dur').addEventListener('input', e => { state.duration = +e.target.value; $('durLbl').textContent = `${state.duration} s`; drawTimelineBase(); });
$('slow').addEventListener('click', e => { state.slow = !state.slow; e.currentTarget.setAttribute('aria-pressed', String(state.slow)); });
$('guided').addEventListener('click', e => {
  state.guided = !state.guided; e.currentTarget.setAttribute('aria-pressed', String(state.guided));
  if (state.guided) { state.t = 0; state.passed = -1; setPlaying(true); } else { $('capGo').hidden = true; select({ component: null }, true); }
});
$('back').addEventListener('click', () => select({ component: null }, true));
function openInspector(open, refit = true) {
  const was = !$('insp').classList.contains('closed'); if (was === open) return;
  $('insp').classList.toggle('closed', !open); $('inspOpen').classList.toggle('hide', open);
  applyInsets(); if (refit) stage.focus(stage.getSelected());
}
$('inspToggle').addEventListener('click', () => openInspector($('insp').classList.contains('closed')));
$('inspOpen').addEventListener('click', () => openInspector(true));
$('inspClose').addEventListener('click', () => { openInspector(false, false); select({ component: null }, true); });
addEventListener('keydown', e => {
  const tag = e.target && e.target.tagName, step = state.mode === 'step';
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (e.code === 'Space' || (step && e.code === 'Enter')) { e.preventDefault(); if (tag === 'BUTTON') e.target.blur(); if (step) stepNext(1, !e.repeat); else if (!e.repeat) $('play').click(); }
  // arrows always work, in either mode, and may be tapped quickly or held down
  else if (e.code === 'ArrowRight') { e.preventDefault(); if (tag === 'BUTTON') e.target.blur(); if (step) stepNext(1); else $('stepFwd').click(); }
  else if (e.code === 'ArrowLeft') { e.preventDefault(); if (tag === 'BUTTON') e.target.blur(); if (step) stepNext(-1); else $('stepBack').click(); }
  else if (e.code === 'Escape') select({ component: null }, true);
});
addEventListener('keyup', e => { if (e.code === 'Space' && e.target && e.target.tagName === 'BUTTON') e.preventDefault(); });

// ------------------------------------------------------------------------------------------
// Hover and click on the diagram

const tip = $('tooltip'), sceneEl = $('scene');
let pointer = null, hoverDirty = false, downAt = null;
sceneEl.addEventListener('pointermove', e => { pointer = e; hoverDirty = true; if (e.buttons) nudge(); });
sceneEl.addEventListener('pointerleave', () => { tip.hidden = true; pointer = null; stage.setHover(null); });
sceneEl.addEventListener('pointerdown', e => { downAt = [e.clientX, e.clientY]; tip.hidden = true; nudge(); });
sceneEl.addEventListener('wheel', () => nudge(), { passive: true });
sceneEl.addEventListener('pointerup', e => {
  if (e.button !== 0 || !downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
  const p = stage.pick(e.clientX, e.clientY), u = stage.resolve(p.unit);
  if (u && u.type === 'body') { toggleBody(); return; }
  if (u && u.type === 'tier') { toggleTier(u.tier); return; }
  if (u && ['orth', 'phon', 'letter', 'phoneme'].includes(u.type)) select({ unit: u });
  else if (p.component) select({ component: p.component }, true);
});
function tipHTML(title, role, live, src, action) { return `<h3>${esc(title)}</h3><p>${esc(role)}</p>${live ? `<div class="live">${esc(live)}</div>` : ''}${src ? `<div class="src">Coltheart et al. (2001), ${src}</div>` : ''}${action ? `<div class="act">${action}</div>` : ''}`; }
function doHover() {
  if (!hoverDirty || !pointer || downAt && pointer.buttons) return; hoverDirty = false;
  const p = stage.pick(pointer.clientX, pointer.clientY), u = stage.resolve(p.unit), k = Math.floor(state.t);
  let html = null;
  if (u && u.type === 'feat') { const li = state.sim.inputLetters[u.p], n = model.letterFeat[li].reduce((a, b) => a + b, 0); html = tipHTML(`Feature set, position ${u.p + 1}`, 'Fourteen strokes can make up a letter. Each stroke has a feature-present unit and a feature-absent unit; exactly one of each pair is on once the string is clamped.', state.t >= 1 ? `input “${letterSym(li)}”: ${n} present-units on, ${14 - n} absent-units on` : 'not yet clamped (cycle 1)', 'p. 215'); }
  else if (u && u.type === 'letter') html = tipHTML(`Letter unit “${letterSym(u.id)}”, position ${u.p + 1}`, 'Fill level = activation. Fed by matching features, fed back by words that contain it here.', `activation ${f3(buf.letters[u.p * NLET + u.id])} at cycle ${k}`, 'pp. 214–215', 'Click to see its inputs');
  else if (u && u.type === 'phoneme') { const i = u.p * NPH + u.id; html = tipHTML(`Phoneme unit /${phonSym(u.id)}/, set ${u.p + 1}`, 'Fill level = activation; colour = which route is feeding it now. It is named once it passes the criterion line.', `activation ${f3(buf.phonemes[i])} at cycle ${k}\nfrom lexical route ${buf.lexIn[i].toFixed(4)}\nfrom Sublexical route     ${buf.gpcIn[i].toFixed(4)}`, 'pp. 216–218', 'Click to see its inputs'); }
  else if (u && u.type === 'orth') html = tipHTML(`Word unit ${model.orthWords[u.id].toUpperCase()}`, 'Cells: amber where the letter in that position excites this word, violet where it inhibits it. Bar: activation.', `activation ${f3(buf.orth[u.id])} · frequency ${model.orthFreq[u.id].toLocaleString()}`, 'pp. 215–216', 'Click to see its inputs');
  else if (u && u.type === 'phon') html = tipHTML(`Pronunciation unit /${ipaStr(model.phonForms[u.id])}/`, `Linked one-to-one with ${model.p2o[u.id].map(w => model.orthWords[w].toUpperCase()).join(', ')}. Cells: amber where the phoneme in that set supports it, violet where it opposes it.`, `activation ${f3(buf.phon[u.id])}`, 'pp. 214–216', 'Click to see its inputs');
  else if (u && u.type === 'gpcLetter') { const at = TABLE1.gpcOnset + u.p * TABLE1.gpcInterval, r = state.sim.result; html = tipHTML(`GPC input, letter position ${u.p + 1}`, `This position becomes available to the route on cycle ${at}. Until then the route cannot see it, whatever the letter units are doing. The route stops adding letters once the string is named.`, r.named && state.opts.gpcRoute && at > r.cycle ? `never reached in this run: named at cycle ${r.cycle}, before cycle ${at}` : null, 'pp. 216–217'); }
  else if (u && u.type === 'gpcOut') { const g = frameAt(k).gpc, s = g && g.slots[u.p]; html = s ? tipHTML(`Rule output, phoneme set ${u.p + 1}`, 'Sent to the phoneme system on every cycle. Its strength is .055 × the mean activation of the letters the rule consumed.', `/${s.blank ? 'end of word' : ipa(s.sym)}/  +${(TABLE1.gpcExc * s.act).toFixed(4)} per cycle`, 'p. 217') : null; }
  else if (u && u.type === 'tier') html = tipHTML(`${TIER_NAME[u.tier]} rules`, TIER_INFO[u.tier], `${(model.rulesByType[u.tier] || []).length} rules · currently ${state.opts.rules[u.tier] ? 'ON' : 'OFF'}`, 'pp. 216–217', 'Click to switch this tier on or off');
  else if (u && u.type === 'body') html = tipHTML(INFO_BODY.title, INFO_BODY.role, `currently ${state.opts.rules.body ? 'ON' : 'OFF'} · ${(model.rulesByType.body || []).length} rules`, null, 'Click to switch');
  else if (p.group && GROUPS[p.group]) { const G = GROUPS[p.group]; html = tipHTML(G.title, G.role, `members: ${G.members.map(k => INFO[k].title.replace(/ \(.*\)$/, '')).join(', ')}`, G.page); }
  else if (p.pipe && stage.pipes[p.pipe]) { const inf = stage.pipes[p.pipe].info; html = tipHTML(inf.title, inf.role, null, 'pp. 214–218, Table 1'); }
  else if (p.component) { const m = INFO[p.component]; html = tipHTML(m.title, m.role, null, m.src, 'Click to zoom in'); }
  sceneEl.classList.toggle('hot', !!(u || p.component)); stage.setHover(p.component);
  if (!html) { tip.hidden = true; return; }
  tip.innerHTML = html; tip.hidden = false;
  tip.style.left = Math.min(pointer.clientX + 16, innerWidth - tip.offsetWidth - 12) + 'px'; tip.style.top = Math.min(pointer.clientY + 16, innerHeight - tip.offsetHeight - 12) + 'px';
}
const TIER_INFO = {
  multi: 'Graphemes of three or more letters, such as igh or tch, and split graphemes such as a·e. Tried first, so that igh is never read as three separate letters.',
  cs: 'Rules that depend on neighbouring letters, such as c before e, i or y giving /s/. Tried second.',
  two: 'Two-letter graphemes such as ch, th, ee and ou. They can only match once both letters have arrived, which is why a first letter can be re-parsed.',
  mphon: 'The one rule that gives two phonemes from one letter: x → /ks/.',
  sing: 'One letter, one phoneme, with separate rules for initial, medial and final position where needed (y gives /j/, /ɪ/ or /aɪ/). Tried last.',
  out: 'Applied to the assembled phoneme string: phonotactic fixes such as n → ŋ before k, and final s → z after a voiced phoneme.',
};
const INFO_BODY = { title: 'Body–rime rules (extension)', role: 'Rules that translate a whole word body (vowel + following consonants) into its rime in one step, once the end of the word is known. They are not part of the 2001 model, which used grapheme rules only; switch them on to compare.' };

// ------------------------------------------------------------------------------------------
// Layout + main loop

function applyInsets() {
  nudge(1400);
  const w = sceneEl.clientWidth || innerWidth, h = sceneEl.clientHeight || innerHeight, narrow = w < 900;
  const open = !$('insp').classList.contains('closed');
  // in the overview the input card sits over an empty corner of the diagram; when zoomed in, stay clear of it
  const bar = document.querySelector('.topbar'), barH = bar && bar.offsetHeight ? bar.offsetHeight + 20 : 150;
  stage.resize(w, h, { left: 10, right: open && !narrow ? 342 : 10, top: narrow || state.sel.component ? barH : 10, bottom: narrow ? 250 : 196 });
}
function layout() {
  applyInsets(); stage.focus(stage.getSelected(), true);
  if (state.run) drawTimelineBase();
}
addEventListener('resize', layout);
if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') document.fonts.ready.then(() => { refreshLabels(); if (state.run) { stage.setRun(state.run, state.word); drawTimelineBase(); } });

let lastNow = performance.now(), lastDraw = 0, lastT = -1, busyUntil = 0;
const nudge = (ms = 900) => { busyUntil = performance.now() + ms; };
function loop(now) {
  const dt = Math.min(0.1, Math.max(0.001, (now - lastNow) / 1000)); lastNow = now;
  advance(dt);
  // redraw only while something is moving; when idle, tick slowly (keeps hover and the body–rime lamp alive)
  const moving = state.playing || state.stepAnim || stage.isFlying() || hoverDirty || tlDrag || now < busyUntil || state.t !== lastT;
  if (moving || now - lastDraw > (stage.bodyOn() ? 50 : 250)) {
    lastDraw = now; lastT = state.t;
    if (state.sim) renderAt(state.t, now / 1000, dt);
    doHover();
    stage.render();
  }
  requestAnimationFrame(loop);
}

$('word').value = 'pint';
simulate('pint');
layout();
setTimeout(() => setPlaying(true), 700);
requestAnimationFrame(loop);

// handle for the console and for automated checks
globalThis.__drc = { state, stage, simulate, select, setPlaying, start,
  bench: (n = 120) => { let u = 0, r = 0; for (let i = 0; i < n; i++) { const a = performance.now(); renderAt((i / n) * state.N, i / 60, 1 / 60); const b = performance.now(); stage.render(); u += b - a; r += performance.now() - b; } return { update: +(u / n).toFixed(2), draw: +(r / n).toFixed(2), calls: stage.renderer.info.render.calls }; },
  seek: t => { setPlaying(false); state.stepAnim = null; state.t = Math.min(state.N, Math.max(0, t)); } };
