# Master prompt — DRC Reading Lab, version 2

Build **the** teaching aid for the dual-route cascaded model of reading aloud (Coltheart, Rastle, Perry,
Langdon & Ziegler, 2001). A learner who has never seen the model should be able to type any letter string,
press *Read aloud*, and come away able to explain: what the components are, what is connected to what, in
what order activation arrives, how the two routes interact, and why the output came out as it did.

The simulation engine (`src/drc.js`, specified in `docs/SPEC.md`) is settled and stays as it is. This prompt
governs the visualizer only.

## 0. The one rule

**Every visual element must communicate a claim of the model. If it doesn't, remove it.**
No decoration: no LED-style lettering, no glow for its own sake, no star fields, no point clouds that cannot be
read. Colour, size, motion and position are reserved for meaning:

| Channel | Means |
|---|---|
| Fill level of a unit | its activation (0–1) |
| Cyan | visual input (features, letters) |
| Amber | lexical route excitation |
| Rose | GPC (nonlexical) route |
| Violet | inhibition |
| Green | naming criterion reached / named output |
| Mint | post-2001 extension (body–rime rules) |
| Arrowhead / round end on a pathway | excitatory / inhibitory connection (the convention of Fig. 7) |
| A pulse travelling along a pathway | the signal one component sends another during one processing cycle |

## 1. It is a cognitive architecture diagram you can operate

- Lay the model out like Fig. 7 of the paper, in 3D: print → visual feature units → letter units; the lexical
  route (orthographic input lexicon → phonological output lexicon) on one side; the GPC rule system on the
  other; both converging on the phoneme system → speech. The semantic system is drawn dashed and labelled
  "not implemented (2001)".
- **Every component is an enclosed, titled box.** A learner can count the components at a glance.
- **Every connection in Fig. 7 is a visible pathway between two boxes**, always present (dim when idle),
  ending in an arrowhead (excitation) or a round end (inhibition), with its Table 1 weight shown beside it.
  Connections with weight 0 in Table 1 are not drawn. Lesioned pathways are shown cut.
- Text must be readable with the whole architecture in view. Anything that cannot be made readable at that
  distance belongs in the focused view or the inspector, not in the overview.

## 2. Show the cascade discretely

The defining claim is *cascaded* processing: every component passes on whatever activation it has on every
cycle, without waiting to finish. The learner must be able to see that happen cycle by cycle.

- One **pulse per pathway per cycle**: it leaves the sending box when a cycle ends and lands on the receiving
  box when the next begins. Its size reflects the size of the signal actually sent on that cycle.
- **Slow the first cycles down** so the wavefront is visible: features clamp (cycle 1), reach letters (2),
  reach the orthographic lexicon (3), and so on. Later cycles play faster; pulses merge into a stream.
- Each box shows **when input first arrived** and **when its units first became active** (they differ, and the
  difference is part of the lesson).
- A **cascade timeline** under the model shows every component as a row across the whole run: when it became
  active and how strongly, the cycles at which the GPC route received each letter, and the naming point. It is
  also the scrubber.
- Stepping forward or back one cycle is animated, never a jump cut.
- Whole run: 1–30 s, default about 10 s. Any word or nonword up to 8 letters.

## 3. Sublexical conversion is a main stage, not a side panel

The GPC route gets as much space and care as the lexicons.

- Letters arrive **one at a time, left to right**: the first on cycle 10, then one every 17 cycles, with a
  visible countdown to the next letter.
- Show, large enough to read in the overview: the letters available so far, how they are **grouped into
  graphemes**, **which rule fired** for each grapheme and from which tier of the search order
  (multi-letter → context-sensitive → two-letter → x → single-letter, then output rules), and the phoneme each
  grapheme sends on, with its strength (.055 × mean letter activation).
- **Re-parsing is an event**: when a new letter changes an earlier phoneme (c → /k/ becomes ch → /tʃ/), show the
  old phoneme being replaced, because the already-active old phoneme is what makes "whammy" and
  position-of-irregularity effects happen.
- The rule-set controls live here: a switch per rule tier, and a featured **body–rime switch** with an
  unmistakable on/off state, labelled as a DRC 1.2 extension that is not part of the 2001 model.

## 4. The lexical route shows interaction, not just accumulation

- Each lexicon lists its **current candidates by name**, ranked, each with an activation bar. Rankings reorder
  smoothly as competition plays out.
- For each candidate, show **why**: which letter positions excite it and which inhibit it (orthographic
  lexicon); which phoneme positions support or oppose it (phonological lexicon).
- Show the **one-to-one links between a spelling and its pronunciation** and the signals travelling both ways
  (orthographic → phonological, and the feedback back up), plus feedback from the orthographic lexicon to
  letters and from phonemes to the phonological lexicon.
- Show within-lexicon competition (lateral inhibition) as its own signal.

## 5. The phoneme system is where the routes meet

- Each position is a bucket that fills toward the **naming criterion line**. Its fill colour shows which route
  is feeding it at that moment ("two hoses filling one bucket", not a horse race).
- When the routes disagree, the rival phoneme is shown beside the winner, with the inhibition between them.
- Naming is the paper's left-to-right scan: show it, then show the spoken output and the latency in cycles.

## 6. Interaction

- **Hover** anything (box, unit, pathway): its name, its role in the model, its live values, and the page of
  the paper it comes from.
- **Click a component**: the camera glides to it and the inspector shows its detail. **Click a unit** (a word,
  a letter, a phoneme): the inspector shows its activation over time and exactly what is feeding and
  inhibiting it on the current cycle.
- **Guided mode**: playback pauses at each key moment (first input to each component, each GPC letter, each
  conflict, criterion crossings, naming) with a one-sentence explanation, and the camera moves to where it is
  happening.
- **Key-press mode**: as an alternative to timed playback, nothing moves until the learner presses a key
  (Space or →; ← goes back). One press advances to the next key moment, by 1, 5 or 10 cycles, or to the next
  GPC letter, whichever they choose. Each move is animated.
- A running **caption** always says, in plain language, what is happening now.
- Controls for the paper's lesions (each route on/off) and the naming criterion (speeded .43, at leisure .70).
- Keyboard: space (play/pause), ← → (step), Esc (back to overview).

## 7. Motion and feel

- 60 frames per second. No per-frame work that scales with the vocabulary beyond simple array reads.
- Every change eases: camera moves, re-ranking, fills, panel transitions. Nothing snaps, nothing flickers.
- Crisp text at every zoom level. No bloom or blur over text.
- Controls respond instantly; a new word starts playing without a visible stall.

## 8. Honesty

- Every animated value comes from the engine's recorded state. No scripted or decorative animation of the
  model's behaviour.
- The app states that the vocabulary and GPC rules are the authors' DRC 1.2 language files standing in for the
  unreleased 2001 lists.

## 9. Done means

1. `tests/sanity.js` and `tests/smoke_page.py` pass.
2. Seen in a real browser at 1440 × 900: every box title, every candidate word and every GPC grapheme, rule
   and phoneme is legible with the whole architecture in view.
3. For PINT, a viewer can point to: the cycle letters first activate, the cycle the orthographic lexicon first
   responds, the moment the GPC route delivers /ɪ/ against the lexical /aɪ/, and the naming cycle.
4. For CHEF, the c → /k/ to ch → /tʃ/ re-parse is visible as it happens.
5. For STARN, the candidates START, STARS, STARK are visible by name and visibly inhibited by the final letter.
6. No console errors; smooth playback and scrubbing.
