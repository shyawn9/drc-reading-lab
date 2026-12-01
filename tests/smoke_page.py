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
""" + "\n".join(f"const {n} = mk('{n}');" for n in names)

test = r"""
const words = ['pint', 'chef', 'starn', 'brane', 'a', 'qqqq', 'scratchy', 'thought'];
let frames = 0;
const settings = [
  {},
  { rules: { body: true } },
  { gpcRoute: false },
  { lexicalRoute: false },
  { rules: { sing: false, out: false } },
  { params: { criterion: 0.7 } },
];
for (const s of settings) {
  state.opts = { lexicalRoute: true, gpcRoute: true, rules: Object.fromEntries(RULE_CATEGORIES.map(c => [c.id, c.default])), params: { criterion: 0.43 } };
  if (s.rules) Object.assign(state.opts.rules, s.rules);
  if (s.params) Object.assign(state.opts.params, s.params);
  if (s.gpcRoute === false) state.opts.gpcRoute = false;
  if (s.lexicalRoute === false) state.opts.lexicalRoute = false;
  for (const w of words) {
    simulate(w);
    for (let t = 0; t <= state.N; t += Math.max(1, state.N / 10) + 0.37) { state.t = t; updateScene(t, t); frames++; }
    state.t = state.N; updateScene(state.N, 1);
  }
}
// queued startup callbacks
for (const fn of __raf.splice(0, 5)) fn();
print('events for pint:'); simulate('pint'); for (const e of state.events) print('  ' + e.t + ' [' + e.kind + '] ' + e.text);
print('events for chef:'); simulate('chef'); for (const e of state.events) print('  ' + e.t + ' [' + e.kind + '] ' + e.text);
state.opts.rules.body = true; print('events for yacht with body rules:'); simulate('yacht'); for (const e of state.events) print('  ' + e.t + ' [' + e.kind + '] ' + e.text);
print('SMOKE OK: ' + frames + ' frames rendered across ' + settings.length + ' settings × ' + words.length + ' strings');
"""

with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as f:
    f.write(stub + "\n" + code + "\n" + test)
jsc = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc"
r = subprocess.run([jsc, f.name], capture_output=True, text=True, timeout=900)
print(r.stdout[-6000:]); print(r.stderr[-3000:], file=sys.stderr)
sys.exit(0 if "SMOKE OK" in r.stdout else 1)
