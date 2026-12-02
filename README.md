# DRC Reading Lab

An interactive 3D model of the dual-route cascaded (DRC) model of reading aloud
(Coltheart, Rastle, Perry, Langdon & Ziegler, 2001, *Psychological Review*, 108, 204–256).

Type any word or nonword (up to 8 letters). The model runs cycle by cycle and the page plays the run back
over 1–30 seconds (10 s by default), showing every layer and the connections between them as activation flows.

## Open it

- **Online:** https://shyawn9.github.io/drc-reading-lab/ (nothing to install; share this link).
- **Double-click `dist/drc-reading-lab.html`.** It runs in any modern browser. It needs an internet
  connection the first time, to load the Three.js 3D library.

## What's where

| Path | What it is |
|---|---|
| `docs/MASTER_PROMPT.md` | The brief the visualizer is built to (version 2): what every visual element must communicate. |
| `docs/index.html` | The built page GitHub Pages serves (written by `tools/build.py`; one file, so a reload never mixes old and new code). |
| `docs/SPEC.md` | The model as the 2001 paper specifies it, with page references, and every place where we had to choose (D1–D11). |
| `src/drc.js` | The simulation engine (equations, Table 1 parameters, serial GPC route, naming criterion). |
| `src/stage.js` | The 3D architecture: enclosed components, pathways with per-cycle pulses, lexicon candidates, the GPC stage, phoneme buckets. |
| `src/app.js`, `index.html` | Playback (slowed early cycles), cascade timeline, guided mode, inspector, hover and click. |
| `src/ui3d.js`, `src/common.js` | Drawing kit (text, tiles, pipes) and shared naming helpers. |
| `src/data.js` | Vocabulary, letter features, phonemes and GPC rules, generated from `data/`. |
| `data/` | The authors' DRC 1.2 language files (from maxcoltheart.wordpress.com/drc). |
| `tests/sanity.js` | Engine checks against the paper (STRAP timing from Fig. 9, CHEF/STARN, regularity, lesions). |
| `tests/smoke_page.py` | Runs the whole page script headlessly through many words and settings. |

## Rebuild after changes

Run these from this folder. No installs are needed; they use the Python and JavaScriptCore that ship with macOS.

```bash
python3 tools/build_data.py
python3 tools/build.py
/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m tests/sanity.js
python3 tests/smoke_page.py
```

## Fidelity notes

- Architecture, equations, parameters (Table 1), GPC timing (cycle 10, then every 17 cycles), rule order and the
  naming criterion follow the 2001 paper.
- The 2001 vocabulary (7,981 CELEX words) and GPC rules (Rastle & Coltheart, 1999b, Appendix B) were never released.
  This uses the authors' later DRC 1.2 language files instead (8,017 words of Australian English; the 236 non-body
  rules). Latencies land close to the paper's (words ≈ 77 cycles, nonwords ≈ 150) but are not identical.
- Body–rime rules are a post-2001 extension: off by default, and marked in mint when switched on.
