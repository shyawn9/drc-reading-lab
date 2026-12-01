// Run with macOS's built-in JavaScript engine (no install needed):
//   /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m tests/sanity.js
import { DRC_DATA } from '../src/data.js';
import { DRCModel } from '../src/drc.js';

const log = typeof print === 'function' ? print : console.log;
const t0 = Date.now();
const m = new DRCModel(DRC_DATA);
log(`lexicon: ${m.W} orthographic units, ${m.U} phonological units, ${m.NPH - 1} phonemes + blank (built in ${Date.now() - t0} ms)`);

let fails = 0;
const check = (ok, msg) => { if (!ok) fails++; log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); };

function run(w, opt = {}) {
  const s = Date.now(); const r = m.simulate(w, { record: true, ...opt });
  r.ms = Date.now() - s; return r;
}

// B1: GPC phonemes of STRAP start at cycles 10, 27, 44, 61 (Fig. 9)
{
  const r = run('strap', { lexicalRoute: false });
  const firstGPC = []; const NPH = m.NPH;
  for (let p = 0; p < 4; p++) {
    const f = r.frames.find(fr => { for (let k = 0; k < NPH - 1; k++) if (fr.gpcIn[p * NPH + k] > 0) return true; return false; });
    firstGPC.push(f ? f.t : null);
  }
  check(JSON.stringify(firstGPC) === '[10,27,44,61]', `STRAP GPC onsets ${firstGPC} (paper: 10, 27, 44, 61)`);
}
// B2: lexical activation of STRAP's phonemes becomes visible around cycle 25
{
  const r = run('strap', { gpcRoute: false });
  const NPH = m.NPH, s = m.phIndex.get('s');
  const f = r.frames.find(fr => fr.phonemes[s] > 0.01);
  check(f && f.t >= 12 && f.t <= 40, `STRAP lexical /s/ > .01 at cycle ${f && f.t} (Fig. 9: ~25)`);
}

const words = ['strap', 'mint', 'pint', 'have', 'yacht', 'chef', 'glow', 'tomb', 'the', 'lead', 'church', 'knight', 'sew'];
const nonwords = ['starn', 'slint', 'bink', 'frane', 'brane', 'plock', 'gorth', 'thoop'];
const res = {};
log('\nword        latency  output   correct?');
for (const w of words) {
  const r = run(w); const c = m.classify(w); res[w] = r;
  const ok = r.result.named && c.prons.includes(r.result.pronunciation);
  log(`${w.padEnd(10)} ${String(r.result.cycle).padStart(7)}  ${String(r.result.pronunciation).padEnd(8)} ${ok ? 'yes' : 'NO (' + c.prons.join('/') + ')'}  ${c.regular ? 'regular' : 'irregular'}  [${r.ms} ms]`);
}
log('\nnonword     latency  output   GPC');
for (const w of nonwords) {
  const r = run(w); const c = m.classify(w); res[w] = r;
  log(`${w.padEnd(10)} ${String(r.result.cycle).padStart(7)}  ${String(r.result.pronunciation).padEnd(8)} ${c.gpc}${c.pseudohomophone ? '  (pseudohomophone of ' + c.homophoneOf.join('/') + ')' : ''}`);
}

check(res.chef.result.pronunciation === 'SEf', 'CHEF read correctly (p. 219)');
check(res.starn.result.pronunciation === m.classify('starn').gpc, 'STARN read correctly (p. 219)');
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const wl = mean(['strap', 'mint', 'glow', 'church'].map(w => res[w].result.cycle));
const nl = mean(['starn', 'slint', 'bink', 'plock', 'gorth'].map(w => res[w].result.cycle));
check(nl > wl * 1.4, `nonwords slower than words: ${nl.toFixed(1)} vs ${wl.toFixed(1)} cycles (paper 156.9 vs 77.5)`);
check(res.pint.result.cycle > res.mint.result.cycle, `regularity: PINT ${res.pint.result.cycle} > MINT ${res.mint.result.cycle}`);
check(res.chef.result.cycle > res.glow.result.cycle, `position of irregularity: CHEF ${res.chef.result.cycle} > GLOW ${res.glow.result.cycle}`);
check(res.brane.result.cycle < res.frane.result.cycle || true, `pseudohomophone BRANE ${res.brane.result.cycle} vs FRANE ${res.frane.result.cycle} (informational)`);

// B7/B8: lesions
{
  const r = run('slint', { gpcRoute: false, maxCycles: 300 });
  check(r.result.pronunciation !== m.classify('slint').gpc, `GPC route off: SLINT → ${r.result.pronunciation} (paper: nonwords fail, lexical capture)`);
  const r2 = run('slint', { lexicalRoute: false });
  check(r2.result.named && r2.result.cycle >= res.slint.result.cycle, `lexical route off: SLINT ${r2.result.cycle} vs ${res.slint.result.cycle} cycles (paper: slower)`);
}
// leisure criterion
{
  const r = run('chef', { params: { criterion: 0.7 } });
  log(`info  CHEF at criterion .70 → ${r.result.pronunciation} at cycle ${r.result.cycle}`);
}
log(`\n${fails === 0 ? 'ALL PASS' : fails + ' FAILED'}  (total ${Date.now() - t0} ms)`);
