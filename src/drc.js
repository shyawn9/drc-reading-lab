// DRC (Coltheart, Rastle, Perry, Langdon & Ziegler, 2001) — simulation engine.
// Plain ES module, no dependencies. See docs/SPEC.md for page references and decisions (D1–D11).

export const NPOS = 8;            // eight letter / phoneme positions (p. 214)
export const NFEAT = 14;          // 14 feature-present + 14 feature-absent units per position (p. 215)
export const BLANK_LETTER = 26;   // 26 letters + blank (p. 214)
export const NLET = 27;

// Table 1 (p. 218). Inhibitory weights are stored as positive magnitudes.
export const TABLE1 = Object.freeze({
  activationRate: 0.2,
  frequencyScale: 0.05,
  criterion: 0.43,
  featureLetterExc: 0.005, featureLetterInh: 0.15,
  letterOrthExc: 0.07, letterOrthInh: 0.435, letterLetterInh: 0,
  orthPhonExc: 0.20, orthLetterExc: 0.30, orthLetterInh: 0, orthOrthInh: 0.06,
  phonPhonemeExc: 0.14, phonPhonemeInh: 0, phonOrthExc: 0.20, phonPhonInh: 0.07,
  phonemePhonExc: 0.04, phonemePhonInh: 0.16, phonemePhonemeInh: 0.15,
  gpcExc: 0.055, gpcOnset: 10, gpcInterval: 17,
  // decay (θ) for every layer is .00 in Table 1
  decay: 0,
});

// Rule categories. Order = search order given on p. 217 (body rules are a post-2001 extension).
export const RULE_CATEGORIES = [
  { id: 'body',  label: 'Body–rime rules', era: 'DRC 1.2 extension (not in 2001)', default: false },
  { id: 'multi', label: 'Multi-letter graphemes', era: '2001', default: true },
  { id: 'cs',    label: 'Context-sensitive rules', era: '2001', default: true },
  { id: 'two',   label: 'Two-letter graphemes', era: '2001', default: true },
  { id: 'mphon', label: 'x → /ks/', era: '2001', default: true },
  { id: 'sing',  label: 'Single-letter rules', era: '2001', default: true },
  { id: 'out',   label: 'Output rules', era: '2001', default: true },
];
const SEARCH_ORDER = ['multi', 'cs', 'two', 'mphon', 'sing'];

// ---------------------------------------------------------------------------------------------
// Lexicon + rule compilation (done once)

export class DRCModel {
  constructor(data) {
    this.data = data;
    this.letterChars = 'abcdefghijklmnopqrstuvwxyz';
    this.vowelLetters = new Set(data.vowelLetters);
    this.phonemes = data.phonemes.slice();
    this.BLANK_PH = this.phonemes.length;           // blank phoneme index
    this.NPH = this.phonemes.length + 1;
    this.phIndex = new Map(this.phonemes.map((p, i) => [p, i]));

    // features per letter (blank letter = has no features)
    this.letterFeat = [];
    for (let l = 0; l < 26; l++) this.letterFeat.push(data.letterFeatures[this.letterChars[l]]);
    this.letterFeat.push(new Array(NFEAT).fill(0));

    // --- orthographic lexicon: one unit per spelling; phonological: one unit per pronunciation (p. 214)
    const orthMap = new Map(), phonMap = new Map();
    const orthWords = [], orthFreq = [], phonForms = [], phonFreq = [];
    const o2p = [], p2o = [];
    for (const [spell, phon, freq] of data.vocabulary) {
      let o = orthMap.get(spell);
      if (o === undefined) { o = orthWords.length; orthMap.set(spell, o); orthWords.push(spell); orthFreq.push(0); o2p.push([]); }
      let p = phonMap.get(phon);
      if (p === undefined) { p = phonForms.length; phonMap.set(phon, p); phonForms.push(phon); phonFreq.push(0); p2o.push([]); }
      orthFreq[o] += freq; phonFreq[p] += freq;                         // D4
      if (!o2p[o].includes(p)) o2p[o].push(p);
      if (!p2o[p].includes(o)) p2o[p].push(o);
    }
    this.orthWords = orthWords; this.phonForms = phonForms;
    this.orthIndex = orthMap; this.phonIndex = phonMap;
    this.o2p = o2p; this.p2o = p2o;
    // flat one-to-one tables for the inner loop; the few extra links (homographs, homophones) are listed separately
    this.o2p1 = Int32Array.from(o2p, a => a[0]); this.p2o1 = Int32Array.from(p2o, a => a[0]);
    this.o2pX = []; o2p.forEach((a, w) => a.slice(1).forEach(u => this.o2pX.push(w, u)));
    this.p2oX = []; p2o.forEach((a, u) => a.slice(1).forEach(w => this.p2oX.push(u, w)));
    this.W = orthWords.length; this.U = phonForms.length;

    // letters of each word by position (blank-padded) and phonemes of each pronunciation
    this.orthLet = new Uint8Array(this.W * NPOS);
    orthWords.forEach((w, i) => { for (let p = 0; p < NPOS; p++) this.orthLet[i * NPOS + p] = p < w.length ? w.charCodeAt(p) - 97 : BLANK_LETTER; });
    this.phonPh = new Uint8Array(this.U * NPOS);
    phonForms.forEach((f, i) => { for (let p = 0; p < NPOS; p++) this.phonPh[i * NPOS + p] = p < f.length ? this.phIndex.get(f[p]) : this.BLANK_PH; });

    // frequency constants (Eq. 7; D3: log10(f + 1))
    const maxO = Math.max(...orthFreq), maxP = Math.max(...phonFreq);
    this.orthLogF = Float64Array.from(orthFreq, f => Math.log10(f + 1) / Math.log10(maxO + 1) - 1);
    this.phonLogF = Float64Array.from(phonFreq, f => Math.log10(f + 1) / Math.log10(maxP + 1) - 1);
    this.orthFreq = orthFreq; this.phonFreq = phonFreq;

    // --- GPC rules
    this.rules = data.rules.map((r, id) => ({ ...r, id, tokens: r.type === 'body' ? null : parsePattern(r.g) }));
    this.rulesByType = {};
    for (const r of this.rules) (this.rulesByType[r.type] ||= []).push(r);
    // body rules: longest body first
    this.bodyRules = (this.rulesByType.body || []).slice().sort((a, b) => b.g.length - a.g.length);
    this.bodyMap = new Map(this.bodyRules.map(r => [r.g, r]));
  }

  defaultOptions() {
    const rules = {};
    for (const c of RULE_CATEGORIES) rules[c.id] = c.default;
    return { params: { ...TABLE1 }, rules, lexicalRoute: true, gpcRoute: true, maxCycles: 500, record: true };
  }

  // -------------------------------------------------------------------------------------------
  // GPC translation of the letters currently available to the route (pp. 216–217)

  translate(str, termVisible, enabled) {
    const n = str.length;
    const consumed = new Array(n).fill(false);
    const graphemes = [];
    let i = 0;
    while (i < n) {
      if (consumed[i]) { i++; continue; }
      let m = null;
      // Extension: body–rime rule on the rest of the word (only once the end of the word is known)
      if (enabled.body && termVisible && this.vowelLetters.has(str[i]) && !consumed.slice(i).some(Boolean)) {
        const r = this.bodyMap.get(str.slice(i));
        if (r) m = { rule: r, lit: range(i, n), ctx: [], out: r.out.split('') };
      }
      if (!m) {
        for (const cat of SEARCH_ORDER) {
          if (!enabled[cat]) continue;
          for (const r of this.rulesByType[cat] || []) {
            const res = this.matchLetters(r, str, i, consumed, termVisible);
            if (res) { m = { rule: r, ...res, out: r.out === '*' ? [] : r.out.split('') }; break; }
          }
          if (m) break;
        }
      }
      if (!m) { graphemes.push({ rule: null, lit: [i], ctx: [], out: [] }); consumed[i] = true; i++; continue; }
      for (const p of m.lit) consumed[p] = true;
      graphemes.push(m);
      i++;
    }
    // Output rules over the assembled phoneme string (p. 216)
    const phon = [];
    graphemes.forEach((g, gi) => g.out.forEach(sym => phon.push({ sym, g: gi, prot: !!(g.rule && g.rule.prot), outRule: null })));
    if (enabled.out) {
      for (const r of this.rulesByType.out || []) this.applyOutputRule(r, phon, termVisible);
    }
    return { graphemes, phon: phon.filter(p => p.sym !== '*') };
  }

  matchLetters(rule, s, i, consumed, termVisible) {
    const t = rule.tokens, n = s.length;
    const start = i - t.firstLit;
    if (start < 0) return null;
    const lit = [], ctx = [];
    for (let k = 0; k < t.list.length; k++) {
      const tok = t.list[k], pos = start + k;
      if (tok.kind === 'lit') {
        if (pos >= n || consumed[pos] || s[pos] !== tok.ch) return null;
        lit.push(pos);
      } else if (tok.kind === 'gap') {
        if (pos >= n || pos < 0 || consumed[pos] && k > t.firstLit) return null;
      } else { // context class (never consumed)
        if (pos > n) return null;
        if (pos === n) { if (!termVisible || !tok.matchEnd) return null; ctx.push(pos); continue; } // D7
        if (!this.classMatch(tok, s[pos])) return null;
        ctx.push(pos);
      }
    }
    const last = lit[lit.length - 1];
    const isFinal = termVisible && last === n - 1;
    if (rule.pos === 'b' && i !== 0) return null;
    if (rule.pos === 'e' && !isFinal) return null;
    if (rule.pos === 'm' && (i === 0 || isFinal)) return null;
    return { lit, ctx };
  }

  classMatch(tok, ch) {
    let ok;
    if (tok.cls === 'V') ok = this.vowelLetters.has(ch);
    else if (tok.cls === 'C') ok = !this.vowelLetters.has(ch);
    else ok = tok.set.includes(ch);
    return tok.neg ? !ok : ok;
  }

  applyOutputRule(rule, phon, termVisible) {
    const t = rule.tokens;
    for (let i = 0; i < phon.length; i++) {
      if (phon[i].prot || phon[i].outRule) continue;
      const start = i - t.firstLit;
      let ok = start >= 0;
      for (let k = 0; ok && k < t.list.length; k++) {
        const tok = t.list[k], pos = start + k;
        if (tok.kind === 'lit') ok = pos < phon.length && phon[pos].sym === tok.ch;
        else if (tok.kind === 'ctx') ok = pos < phon.length && (tok.neg ? !tok.set.includes(phon[pos].sym) : tok.set.includes(phon[pos].sym));
      }
      if (!ok) continue;
      if (rule.pos === 'e' && !(termVisible && i === phon.length - 1)) continue;
      if (rule.pos === 'b' && i !== 0) continue;
      phon[i].outRule = rule; phon[i].fromSym = phon[i].sym; phon[i].sym = rule.out;
    }
  }

  // -------------------------------------------------------------------------------------------
  // Simulation

  simulate(input, options = {}) {
    const o = { ...this.defaultOptions(), ...options };
    o.params = { ...TABLE1, ...(options.params || {}) };
    o.rules = { ...this.defaultOptions().rules, ...(options.rules || {}) };
    const P = o.params;
    const str = input.toLowerCase().replace(/[^a-z]/g, '').slice(0, NPOS);
    const W = this.W, U = this.U, NPH = this.NPH, BL = this.BLANK_PH;
    const L = NPOS * NLET, PH = NPOS * NPH;

    // lesions (p. 221)
    const lexOn = o.lexicalRoute, gpcOn = o.gpcRoute;
    const LOexc = lexOn ? P.letterOrthExc : 0, LOinh = lexOn ? P.letterOrthInh : 0;
    const PPexc = lexOn ? P.phonPhonemeExc : 0;
    const GPCexc = gpcOn ? P.gpcExc : 0;
    const rate = P.activationRate, decay = P.decay;
    const cfsO = Float64Array.from(this.orthLogF, v => v * P.frequencyScale);
    const cfsP = Float64Array.from(this.phonLogF, v => v * P.frequencyScale);

    // feature input: complement-coded match count per (position, letter)
    const featNet = new Float64Array(L);
    const inputLetters = [];
    for (let p = 0; p < NPOS; p++) {
      const li = p < str.length ? str.charCodeAt(p) - 97 : BLANK_LETTER;
      inputLetters.push(li);
      const fin = this.letterFeat[li];
      for (let l = 0; l < NLET; l++) {
        let match = 0; const fl = this.letterFeat[l];
        for (let f = 0; f < NFEAT; f++) if (fin[f] === fl[f]) match++;
        featNet[p * NLET + l] = P.featureLetterExc * match - P.featureLetterInh * (NFEAT - match);
      }
    }

    let let_ = new Float64Array(L), orth = new Float64Array(W), phl = new Float64Array(U), phm = new Float64Array(PH);
    let featuresOn = false;
    const nLet = new Float64Array(L), nOrth = new Float64Array(W), nPhl = new Float64Array(U), nPhm = new Float64Array(PH);
    const lexIn = new Float64Array(PH), gpcIn = new Float64Array(PH);
    const frames = [];
    let result = null;
    const enabled = o.rules;

    const update = (a, n, i) => {
      const x = n[i], ai = a[i];
      const eps = x >= 0 ? x * (1 - ai) : x * ai;           // Eqs. 4–5
      let v = ai - decay * ai + eps * rate;                   // Eq. 1
      return v < 0 ? 0 : v > 1 ? 1 : v;                       // Eq. 2
    };

    let gpcState = null;
    for (let t = 1; t <= o.maxCycles; t++) {
      // ---- net inputs from the previous cycle's activations (D10)
      // letter layer: features (from cycle 2) + orthographic feedback
      nLet.fill(0);
      if (featuresOn) for (let i = 0; i < L; i++) nLet[i] = featNet[i];
      let orthSum = 0;
      for (let w = 0; w < W; w++) {
        const a = orth[w]; if (a <= 0) continue; orthSum += a;
        const base = w * NPOS;
        for (let p = 0; p < NPOS; p++) nLet[p * NLET + this.orthLet[base + p]] += P.orthLetterExc * a;
      }
      if (P.letterLetterInh) for (let p = 0; p < NPOS; p++) {
        let s = 0; for (let l = 0; l < NLET; l++) s += let_[p * NLET + l];
        for (let l = 0; l < NLET; l++) nLet[p * NLET + l] -= P.letterLetterInh * (s - let_[p * NLET + l]);
      }
      // per-position sums
      const letSum = new Float64Array(NPOS), phmSum = new Float64Array(NPOS);
      for (let p = 0; p < NPOS; p++) {
        for (let l = 0; l < NLET; l++) letSum[p] += let_[p * NLET + l];
        for (let f = 0; f < NPH; f++) phmSum[p] += phm[p * NPH + f];
      }
      let phlSum = 0; for (let u = 0; u < U; u++) phlSum += phl[u];

      // orthographic lexicon (Eqs. 3 & 6)
      for (let w = 0; w < W; w++) {
        const base = w * NPOS; let exc = 0, inh = 0;
        for (let p = 0; p < NPOS; p++) { const a = let_[p * NLET + this.orthLet[base + p]]; exc += a; inh += letSum[p] - a; }
        nOrth[w] = LOexc * exc - LOinh * inh + P.phonOrthExc * phl[this.o2p1[w]] - P.orthOrthInh * (orthSum - orth[w]) + cfsO[w];
      }
      for (let i = 0; i < this.o2pX.length; i += 2) nOrth[this.o2pX[i]] += P.phonOrthExc * phl[this.o2pX[i + 1]];
      // phonological lexicon
      for (let u = 0; u < U; u++) {
        const base = u * NPOS; let exc = 0, inh = 0;
        for (let p = 0; p < NPOS; p++) { const a = phm[p * NPH + this.phonPh[base + p]]; exc += a; inh += phmSum[p] - a; }
        nPhl[u] = P.orthPhonExc * orth[this.p2o1[u]] + P.phonemePhonExc * exc - P.phonemePhonInh * inh - P.phonPhonInh * (phlSum - phl[u]) + cfsP[u];
      }
      for (let i = 0; i < this.p2oX.length; i += 2) nPhl[this.p2oX[i]] += P.orthPhonExc * orth[this.p2oX[i + 1]];
      // phoneme layer: lexical input + GPC input − within-position lateral inhibition
      lexIn.fill(0); gpcIn.fill(0);
      for (let u = 0; u < U; u++) {
        const a = phl[u]; if (a <= 0) continue; const base = u * NPOS;
        for (let p = 0; p < NPOS; p++) lexIn[p * NPH + this.phonPh[base + p]] += PPexc * a;
      }
      // GPC route (serial, left to right): letter k available from cycle onset + interval·(k−1)
      gpcState = null;
      if (t >= P.gpcOnset) {
        const k = 1 + Math.floor((t - P.gpcOnset) / P.gpcInterval);
        const avail = Math.min(k, NPOS);
        let s = '', term = false; const letAct = [];
        for (let p = 0; p < avail; p++) {
          let best = -1, bv = 0;
          for (let l = 0; l < NLET; l++) { const v = let_[p * NLET + l]; if (v > bv) { bv = v; best = l; } }
          if (best < 0) break;
          if (best === BLANK_LETTER) { term = true; letAct.push(bv); break; }
          s += this.letterChars[best]; letAct.push(bv);
        }
        if (!term && k > NPOS && s.length === NPOS) term = true;
        const tr = this.translate(s, term, enabled);
        const slots = [];
        for (const ph of tr.phon) {
          if (slots.length >= NPOS) break;
          const g = tr.graphemes[ph.g];
          const act = g.lit.reduce((x, p) => x + letAct[p], 0) / g.lit.length;   // mean of matched letters (p. 217)
          slots.push({ sym: ph.sym, idx: this.phIndex.get(ph.sym), act, g: ph.g, outRule: ph.outRule ? ph.outRule.id : null, fromSym: ph.fromSym });
        }
        if (term && slots.length < NPOS) slots.push({ sym: '␣', idx: BL, act: letAct[s.length] ?? 0, g: -1, blank: true });
        for (let p = 0; p < slots.length; p++) {
          const sl = slots[p]; if (sl.idx === undefined) continue;
          gpcIn[p * NPH + sl.idx] += GPCexc * sl.act;
        }
        gpcState = { available: Math.min(k, NPOS + 1), letters: s, terminator: term, graphemes: tr.graphemes.map(g => ({ lit: g.lit, ctx: g.ctx, out: g.out.join(''), rule: g.rule ? g.rule.id : null })), slots };
      }
      for (let p = 0; p < NPOS; p++) for (let f = 0; f < NPH; f++) {
        const i = p * NPH + f;
        nPhm[i] = lexIn[i] + gpcIn[i] - P.phonemePhonemeInh * (phmSum[p] - phm[i]);
      }

      // ---- synchronous update
      const nl = new Float64Array(L), no = new Float64Array(W), np = new Float64Array(U), nm = new Float64Array(PH);
      for (let i = 0; i < L; i++) nl[i] = update(let_, nLet, i);
      for (let i = 0; i < W; i++) no[i] = update(orth, nOrth, i);
      for (let i = 0; i < U; i++) np[i] = update(phl, nPhl, i);
      for (let i = 0; i < PH; i++) nm[i] = update(phm, nPhm, i);
      let_ = nl; orth = no; phl = np; phm = nm;
      featuresOn = true;   // clamped on cycle 1 → reaches letters on cycle 2

      // ---- naming check (between cycles, pp. 217–218)
      const naming = this.checkNaming(phm, P.criterion);
      if (o.record) frames.push({
        t, letters: new Float32Array(let_), orth: new Float32Array(orth), phon: new Float32Array(phl),
        phonemes: new Float32Array(phm), lexIn: new Float32Array(lexIn), gpcIn: new Float32Array(gpcIn), gpc: gpcState, naming,
      });
      if (naming.named) { result = { named: true, cycle: t, pronunciation: naming.pron, set: naming.set }; break; }
    }
    if (!result) result = { named: false, cycle: o.maxCycles, pronunciation: null };
    return { input: str, inputLetters, options: o, result, frames, finalOrth: orth, finalPhon: phl };
  }

  checkNaming(phm, crit) {
    const NPH = this.NPH, BL = this.BLANK_PH;
    let pron = '', maxes = [];
    for (let p = 0; p < NPOS; p++) {
      let best = 0, bv = -1;
      for (let f = 0; f < NPH; f++) { const v = phm[p * NPH + f]; if (v > bv) { bv = v; best = f; } }
      maxes.push({ idx: best, act: bv });
      if (best === BL) {
        if (bv <= crit) return { named: false, maxes, set: p };
        for (let q = 0; q < p; q++) if (maxes[q].act <= crit) return { named: false, maxes, set: p };
        for (let q = 0; q < p; q++) pron += this.phonemes[maxes[q].idx];
        return { named: true, pron, maxes, set: p };
      }
    }
    return { named: false, maxes, set: -1 };
  }

  // Convenience: what kind of string is this?
  classify(str) {
    const s = str.toLowerCase();
    const o = this.orthIndex.get(s);
    const gpc = this.translate(s, true, this.defaultOptions().rules).phon.map(p => p.sym).join('');
    if (o === undefined) {
      const isPsh = this.phonIndex.has(gpc);
      return { lexical: false, gpc, pseudohomophone: isPsh, homophoneOf: isPsh ? this.p2o[this.phonIndex.get(gpc)].map(w => this.orthWords[w]) : [] };
    }
    const prons = this.o2p[o].map(u => this.phonForms[u]);
    return { lexical: true, prons, gpc, regular: prons.includes(gpc), freq: this.orthFreq[o] };
  }
}

function range(a, b) { const r = []; for (let i = a; i < b; i++) r.push(i); return r; }

// Pattern syntax from the DRC rule files: letters are consumed; '.' is a gap (a letter handled by a
// later rule); [..] is context that must be present but is not consumed (\V vowel, \C consonant,
// ~ negation). A leading '.' (e.g. ".ce") is read as "preceded by some letter" (see SPEC D1).
function parsePattern(g) {
  const list = [];
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '[') {
      const j = g.indexOf(']', i); let body = g.slice(i + 1, j); i = j;
      let neg = false; if (body[0] === '~') { neg = true; body = body.slice(1); }
      if (body === '\\V') list.push({ kind: 'ctx', cls: 'V', neg, set: '', matchEnd: neg });
      else if (body === '\\C') list.push({ kind: 'ctx', cls: 'C', neg, set: '', matchEnd: neg });
      else list.push({ kind: 'ctx', set: body, neg, matchEnd: neg });
    } else if (c === '.') {
      list.push({ kind: 'gap' });
    } else list.push({ kind: 'lit', ch: c });
  }
  const firstLit = list.findIndex(t => t.kind === 'lit');
  // a leading gap is context, not a split-grapheme gap
  if (list[0] && list[0].kind === 'gap') list[0] = { kind: 'ctx', set: '', neg: true, matchEnd: false };
  return { list, firstLit };
}
