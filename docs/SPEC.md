# DRC 2001 — Implementation Specification

Source: Coltheart, Rastle, Perry, Langdon & Ziegler (2001), *Psychological Review*, 108, 204–256.
Page numbers are journal pages. Everything the engine does is listed here; anything the paper
leaves open is listed under **Decisions** with the reading we chose.

## 1. Architecture (pp. 213–215, Fig. 7)

| Layer | Units | Notes |
|---|---|---|
| Visual feature units | 8 positions × (14 feature-present + 14 feature-absent) | Complement-coded (p. 215). Clamped on cycle 1. Empty positions: all present-units off, all absent-units on. |
| Letter units | 8 positions × 27 (26 letters + blank) | Lateral inhibition only within a position (p. 214); letter–letter inhibition = 0 in Table 1. |
| Orthographic input lexicon | one unit per word | Not position-specific; every unit inhibits every other (p. 214). |
| Phonological output lexicon | one unit per pronunciation | Homophones (SO/SEW) share one unit; homographs (LEAD) get one unit per pronunciation (p. 214). |
| Phoneme units | 8 positions × (phonemes + blank) | Lateral inhibition within a position. |
| GPC rule system | serial, rule-based | Feed-forward only, letters → phonemes (p. 213 fn. 5). |
| Semantic system | — | **Not implemented** in 2001 (p. 217). Shown greyed out. |

Connections (p. 213): adjacent layers communicate in both directions, except
(a) orthographic ↔ phonological lexicon: excitatory and one-to-one only;
(b) features → letters: one direction only.

## 2. Activation dynamics (pp. 215–216, Eqs. 1–7)

- Net input (Eq. 3): `n_i = Σ α_ij a_j − Σ γ_ik a_k` (excitatory minus inhibitory inputs, fixed weights per layer pair).
- Scaled input (Eqs. 4–5): `ε_i = n_i (1 − a_i)` if `n_i ≥ 0`; `ε_i = n_i a_i` if `n_i < 0`.
- Update (Eq. 1): `a_i(t+1) = a_i(t) − θ_i a_i(t) + ε_i(t) × activation rate`.
- Clip (Eq. 2): activations stay in [0, 1].
- Frequency (Eqs. 6–7): `CFS_i = (log10 f_i / log10 f_max − 1) × frequency scale`, added to the net
  input of orthographic-lexicon units. Phonological units use the same value as their orthographic
  counterpart (p. 216).

## 3. Lexical non-semantic route (pp. 215–216)

- Letter in set N excites every orthographic unit whose word has that letter in position N and inhibits all others (p. 215). Blank letters count, so a 4-letter word is excited by the blank in positions 5–8.
- Orthographic unit → its phonological unit(s), and back (excitatory).
- Phonological unit excites its phoneme in each set and inhibits the others; blanks after the last phoneme (p. 216).
- Orthographic → letter feedback (excitation .30); phoneme → phonological feedback.

## 4. GPC route (pp. 216–217)

- Starts after **10 cycles** on letter 1; a further letter becomes available every **17 cycles**,
  strictly left to right, until the word is named or position 8 is reached (p. 217).
  So letter k is available from cycle `10 + 17(k − 1)` (STARN: n at cycle 78, p. 219).
- Rules map a grapheme to one phoneme, except x → /ks/ (p. 216). Rule types: multi-letter,
  context-sensitive, position-sensitive (initial / medial / final), two-letter, x, single-letter,
  and **output rules** (phonotactic, e.g. n → ŋ before k; morphophonemic, e.g. final s → z after voiced phonemes) (p. 216).
- Rule search order (p. 217): multi-letter → context-sensitive → two-letter → x → single-letter.
  Leftmost match first; matched letters are removed and matching continues on the remainder;
  output rules then apply to the assembled phoneme string.
- Phoneme input = **GPC excitation (.055) × mean activation of the matched letters** (context letters excluded from the mean), added to the phoneme's net input every cycle (p. 217).
- Word terminators: the blank after the last letter is translated into the blank phoneme, which feeds read-out (p. 217).
- Rule set: **Rastle & Coltheart (1999b), Appendix B** (p. 216) — *not yet in hand; see Decisions D1.*

## 5. Naming (pp. 217–218)

After every cycle, scan phoneme sets left to right. Named when a set's most active unit is the
blank, that blank is above the **criterion (.43)**, and the most active phoneme of every earlier set
is also above .43. Pronunciation = the most active phoneme in each earlier set; latency = the cycle
number. The scan adds no time. Criterion above .70 simulates reading "at leisure" (p. 219).

## 6. Table 1 parameters (p. 218)

| Parameter | Value |
|---|---|
| Activation rate | .2 |
| Frequency scale | .05 |
| Reading-aloud criterion | .43 |
| Feature → letter excitation / inhibition | .005 / .15 |
| Letter → orthographic excitation / inhibition | .07 / .435 |
| Letter → letter inhibition | 0 |
| Orthographic → phonological excitation | .20 |
| Orthographic → letter excitation / inhibition | .30 / 0 |
| Orthographic → orthographic inhibition | .06 |
| Phonological → phoneme excitation / inhibition | .14 / 0 |
| Phonological → orthographic excitation | .20 |
| Phonological → phonological inhibition | .07 |
| Phoneme → phonological excitation / inhibition | .04 / .16 |
| Phoneme → phoneme inhibition | .15 |
| GPC → phoneme excitation | .055 |
| Cycles before GPC route begins | 10 |
| Cycles before next letter accessed | 17 |
| All noise and decay terms | 0 |

## 7. Benchmarks (what the engine must reproduce)

| # | Paper result | Page | How we check |
|---|---|---|---|
| B1 | GPC phonemes of STRAP begin at cycles 10, 27, 44, 61 (Fig. 9) | 234 | exact |
| B2 | Lexical activation of STRAP's phonemes starts around cycle 25 (Fig. 9) | 234–235 | soft window |
| B3 | Word reading: 7,898/7,981 correct; mean 79.7 cycles (SD 6.2, range 59–116) | 219 | ≥ 98% correct; mean within 70–90 |
| B4 | 27 regularisation errors, 26 first-position irregular; criterion > .70 fixes 26 | 219 | errors mostly position-1 irregulars; leisure criterion fixes most |
| B5 | Nonwords: 1.07% errors; errors are lexical captures with late-position differences | 219–220 | GPC-correct readings for our nonword set |
| B6 | Words 77.5 vs matched nonwords 156.9 cycles | 221 | nonwords ≈ 2× word latency |
| B7 | GPC route off → 0% nonwords correct, all lexical captures | 221 | exact |
| B8 | Lexical route off → nonwords slower (156.86 → 167.99) | 221 | nonwords slower |
| B9 | Regularity × frequency: irregular slower, more so at low frequency (Table 2) | 222 | direction |
| B10 | Position of irregularity: earlier irregularity costs more (CHEF > TOMB > GLOW) | 222 | direction |
| B11 | CHEF and STARN both read correctly | 219 | exact |
| B12 | Pseudohomophone advantage (142.6 vs 156.9 cycles) | 221 | direction |

## 8. Decisions (where the paper is silent or the data differ)

- **D1 — GPC rules.** The 2001 rules (R&C 1999b, App. B) are not in hand. Stand-in: the non-body rules
  from the authors' later DRC 1.2 language set (`data/gpcrules`, 236 rules in the same categories the
  paper names). Body–rime rules (1,797, post-2001) are **off by default** and can be switched on as an
  explicitly labelled extension. Replace with Appendix B when available.
- **D2 — Vocabulary.** The 2001 CELEX list (7,981 words) was never released. Stand-in: DRC 1.2
  vocabulary (8,027 entries, Australian English), minus the 10 words longer than 8 letters.
  Phoneme inventory is the 1.2 set (44 phonemes + blank) rather than 2001's 43 + blank.
- **D3 — Zero frequencies.** 777 words have frequency 0; Eq. 7 is undefined for log 0, so we use log10(f + 1).
- **D4 — Shared units.** Orthographic unit frequency = sum over its pronunciations; phonological unit
  frequency = sum over its spellings.
- **D5 — Lateral inhibition** excludes the unit itself (as in McClelland & Rumelhart's IA).
- **D6 — Letters seen by the GPC route** = the most active letter in each available position, using its current activation.
- **D7 — Position constraints during serial assembly.** A grapheme counts as *final* only once the
  word terminator is available; before that, a right-edge grapheme is treated as medial. Context-
  sensitive and multi-letter rules cannot match letters that are not yet available (this is what
  produces whammy effects, p. 233).
- **D8 — Blank phoneme from the GPC route** goes only to the set after the last assembled phoneme.
- **D9 — Feature font.** The paper says both "16-feature" (p. 213) and "14 possible features" (p. 215);
  Table 1 era IA used 14. We use the 14-feature letter definitions from the authors' language files.
- **D10 — Cycle 1.** Features are clamped on cycle 1; letters first change on cycle 2, the orthographic
  lexicon on cycle 3 (p. 217). Implemented as synchronous updates from the previous cycle's state.
- **D11 — Deadline.** Unnamed after 500 cycles → "no response".
- **D12 — Layout by processing stage and by the paper's own groups** (user decision, 2026-12-02, shared with the
  CDP+ lab). Tiers run top to bottom: *shared input* (visual feature units and letter units, read by both routes,
  pp. 214–217); the two routes side by side, each a tinted, labelled frame: the *lexical route* (orthographic input
  lexicon above phonological output lexicon, pp. 214–216) and the *sublexical route* (the rule system, pp. 216–217),
  centred on the tier because one rule system does the whole conversion; then *where the routes meet*, the phoneme
  system, where both routes' input is added together (p. 217). Boxes within a group sit close; groups are separated
  by wider gaps. The two lexicons, previously side by side, are now stacked, and their one-to-one links run along
  the outer (left) side.
- **D13 — Colour by group.** Cyan = shared input; amber = lexical route; rose = sublexical route; coral (#ff8774, the
  mix of amber and rose) = the phoneme system, where the two routes' input is summed; green only for the naming
  criterion and named output (the phoneme system used to be green); violet = inhibition; mint = the body–rime
  extension.
- **D14 — Names shared across the series** (user decision, 2026-12-02). A component keeps the same name in every lab
  unless the model changed it. DRC's names are the base. The rule system is called the *sublexical conversion
  system*, a role name, with *grapheme–phoneme rules* as its subtitle; in CDP+ the same role is filled by a learned
  network (subtitle *TLA network*). The route is called the *sublexical route* (the paper's GPC or nonlexical route;
  the paper's terms stay in tooltips and in Table 1's parameter labels).
- **D15 — The semantic system is dashed, and visible text never relies on the paper's figures** (user decision,
  2026-12-02). The lab is for anyone, not only readers of the paper. The semantic system and its links are drawn with a
  dashed outline, labelled "reading via word meaning · part of the theory · not built", and the legend says what dashed
  means. This keeps the paper's reason for drawing it: part of the dual-route theory, not implemented in the 2001
  model. No visible text says "Fig. N"; citations give pages instead.
- **D16 — Semantic system placement** (user decision, 2026-12-02). The semantic system sits on the far (left) side of the lexical route,
  outside every group frame, level with the gap between the two lexicons; its dashed links meet the lexicons' outer
  edges. It used to sit between the lexical and sublexical routes, which made it look like part of the reading
  routes; it is a general system of word meaning, connected only to the lexicons. The lexical route moved 1.5 units
  inward into the space it left. General rule for the series: components sit close together when they share a
  system, rely directly on each other, or process at similar time points, and nothing sits between or inside
  components it is not part of.
