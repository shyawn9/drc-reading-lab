#!/usr/bin/env python3
"""Headless smoke test of the page script: runs dist/artifact.html's module under macOS JavaScriptCore with
stand-in (no-op) Three.js and DOM objects, then plays every word through every frame and every rule/route
setting. Catches runtime errors in the app logic (not rendering).   python3 tools/../tests/smoke_page.py"""
import json, pathlib, re, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
page = (ROOT / "dist" / "artifact.html").read_text()
code = re.search(r'<script type="module">\n(.*?)\n</script>', page, re.S).group(1)
names = []
for line in code.splitlines():
    if line.startswith("import "):
        m = re.match(r"import \* as (\w+)", line)
        if m: names.append(m.group(1))
        else: names += [n.strip() for n in re.search(r"\{(.*)\}", line).group(1).split(",")]
code = "\n".join(l for l in code.splitlines() if not l.startswith("import "))

stub = r"""
const __handlers = {};
function mk(name) {
  const f = function () {};
  return new Proxy(f, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'then') return undefined;
      if (k === Symbol.iterator) return function* () {};
      if (k === 'addEventListener') return (ev, fn) => { (__handlers[name + ':' + ev] ||= []).push(fn); };
      if (k in t) return t[k];
      return mk(name + '.' + String(k));
    },
    set(t, k, v) { t[k] = v; return true; },
    apply() { return mk(name + '()'); },
    construct() { return mk('new ' + name); },
  });
}
const __els = {};
globalThis.document = { getElementById: id => (__els[id] ||= mk('#' + id)), createElement: t => mk('<' + t + '>'), querySelector: () => null, querySelectorAll: () => [], activeElement: null };
globalThis.addEventListener = (ev, fn) => { (__handlers['window:' + ev] ||= []).push(fn); };
globalThis.devicePixelRatio = 2; globalThis.innerWidth = 1400; globalThis.innerHeight = 900;
const __raf = []; globalThis.requestAnimationFrame = fn => __raf.push(fn);
globalThis.setTimeout = fn => __raf.push(fn);
globalThis.performance = { now: () => Date.now() };
""" + "\n".join(f"const {n} = mk('{n}');" for n in names)

test = r"""
const words = ['pint', 'chef', 'starn', 'brane', 'a', 'qqqq', 'scratchy', 'thought'];
let frames = 0;
const settings = [ {}, { rules: { body: true } }, { gpcRoute: false }, { lexicalRoute: false }, { rules: { sing: false, out: false } }, { params: { criterion: 0.7 } } ];
const units = [{ type: 'orth', id: 100 }, { type: 'phon', id: 100 }, { type: 'letter', p: 0, id: 15 }, { type: 'phoneme', p: 1, id: 3 }];
for (const s of settings) {
  state.opts = { lexicalRoute: true, gpcRoute: true, rules: Object.fromEntries(RULE_CATEGORIES.map(c => [c.id, c.default])), params: { criterion: 0.43 } };
  if (s.rules) Object.assign(state.opts.rules, s.rules);
  if (s.params) Object.assign(state.opts.params, s.params);
  if (s.gpcRoute === false) state.opts.gpcRoute = false;
  if (s.lexicalRoute === false) state.opts.lexicalRoute = false;
  for (const w of words) {
    simulate(w);
    let i = 0;
    for (let t = 0; t <= state.N; t += Math.max(1, state.N / 10) + 0.37) {
      state.sel = { component: ['let', 'orth', 'phon', 'gpc', 'phm', null][i % 6], unit: i % 3 === 0 ? units[i % 4] : null }; lastLive = -1e9; i++;
      state.t = t; renderAt(t, t, 0.016); frames++;
      const sec = secOf(t), back = cycleOf(sec); if (Math.abs(back - Math.min(t, state.N)) > 1e-3) throw new Error('time warp not invertible at ' + t + ' → ' + back);
      for (const u of units) inputsOf(u, Math.floor(t));
    }
    state.playing = true; state.guided = true; state.t = 0; state.passed = -1; for (let j = 0; j < 40; j++) { advance(0.3); if (!state.playing) state.playing = true; } state.guided = false; state.playing = false;
    state.t = state.N; renderAt(state.N, 1, 0.016);
  }
}
state.opts = { lexicalRoute: true, gpcRoute: true, rules: Object.fromEntries(RULE_CATEGORIES.map(c => [c.id, c.default])), params: { criterion: 0.43 } };
for (const w of ['pint', 'chef', 'starn']) {
  simulate(w); print('--- ' + w + ': candidates ' + state.run.cands.orth.map(i => model.orthWords[i]).join(', ') + ' | ' + state.run.cands.phon.map(i => model.phonForms[i]).join(', '));
  print('    onsets ' + JSON.stringify(state.run.onsets));
  for (const e of state.events) if (e.key) print('  ' + e.t + ' [' + e.kind + '] ' + e.text);
}
// key-press mode: every step size must walk forward to the end and back to the start
simulate('pint');
for (const size of ['key', '1', '5', '10', 'gpc']) {
  state.mode = 'step'; state.stepSize = size; state.t = 0; state.stepAnim = null;
  const seen = [0]; let guard = 0;
  while (state.t < state.N && guard++ < 400) { const to = stepTarget(1); if (!(to > state.t)) throw new Error('step ' + size + ' does not advance from ' + state.t); state.t = to; seen.push(to); }
  if (state.t !== state.N) throw new Error('step ' + size + ' never reaches the end');
  guard = 0; while (state.t > 0 && guard++ < 400) { const to = stepTarget(-1); if (!(to < state.t)) throw new Error('step back ' + size + ' stuck at ' + state.t); state.t = to; }
  print('step by ' + size + ': ' + seen.join(' → '));
}
// rapid presses: ten quick taps must move the goal ten steps, without waiting for any animation
state.mode = 'step'; state.stepSize = '1'; state.t = 0; state.stepAnim = null;
for (let i = 0; i < 10; i++) stepNext(1);
if (!state.stepAnim || state.stepAnim.to !== 10) throw new Error('ten rapid presses reached ' + (state.stepAnim ? state.stepAnim.to : state.t) + ', not 10');
for (let i = 0; i < 4; i++) stepNext(-1);
if (state.stepAnim.to !== 6) throw new Error('rapid back presses reached ' + state.stepAnim.to + ', not 6');
for (let i = 0; i < 400 && state.stepAnim; i++) advance(1 / 60);
if (state.stepAnim || state.t !== 6) throw new Error('chase did not settle on 6: ' + state.t);
state.mode = 'play'; state.t = 0; state.stepAnim = null;
for (let i = 0; i < 7; i++) stepTo(Math.floor(stepBase() + 1e-6) + 1);
if (state.stepAnim.to !== 7) throw new Error('play-mode arrow presses reached ' + state.stepAnim.to + ', not 7');
state.stepAnim = null;
print('rapid key presses: OK');
state.mode = 'play';
print('SMOKE OK: ' + frames + ' frames across ' + settings.length + ' settings × ' + words.length + ' strings');
"""

with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as f:
    f.write(stub + "\n" + code + "\n" + test)
jsc = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc"
r = subprocess.run([jsc, f.name], capture_output=True, text=True, timeout=900)
print(r.stdout[-6000:]); print(r.stderr[-3000:], file=sys.stderr)
sys.exit(0 if "SMOKE OK" in r.stdout else 1)
