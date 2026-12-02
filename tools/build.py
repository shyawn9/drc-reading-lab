#!/usr/bin/env python3
"""Bundle index.html + src/*.js into single-file pages in dist/.

  dist/drc-reading-lab.html  — standalone: double-click to open (needs internet for Three.js)
  dist/artifact.html         — same page without the <html>/<head> wrapper, for publishing as an Artifact
  docs/index.html            — copy of the standalone page that GitHub Pages serves (one file, so a reload
                               never mixes old and new code)

Run from the project folder:  python3 tools/build.py
"""
import pathlib, re, datetime

ROOT = pathlib.Path(__file__).resolve().parent.parent
src = lambda p: (ROOT / p).read_text()

MODULES = ["src/data.js", "src/drc.js", "src/ui3d.js", "src/common.js", "src/stage.js", "src/app.js"]   # dependency order
strip_exports = lambda s: re.sub(r"^export (const|class|function) ", r"\1 ", s, flags=re.M)
three_imports, bodies = [], []
for m in MODULES:
    lines = src(m).splitlines()
    for l in lines:
        if l.startswith("import ") and "three" in l and l not in three_imports:
            three_imports.append(l)
    bodies.append(f"// ===== {m} =====\n" + strip_exports("\n".join(l for l in lines if not l.startswith("import "))))
bundle = "\n".join(three_imports) + "\n" + "\n".join(bodies)
assert "</script" not in bundle

stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
page = src("index.html").replace("Build: development copy", f"Build: {stamp}").replace('<script type="module" src="src/app.js"></script>', "<script type=\"module\">\n" + bundle + "\n</script>")
dist = ROOT / "dist"; dist.mkdir(exist_ok=True)
(dist / "artifact.html").write_text(page)
standalone = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
              '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
              + page.replace("<div id=\"app\">", "</head>\n<body>\n<div id=\"app\">", 1) + "\n</body>\n</html>\n")
(dist / "drc-reading-lab.html").write_text(standalone)
(ROOT / "docs" / "index.html").write_text(standalone)
(ROOT / "docs" / ".nojekyll").write_text("")
print(f"build {stamp}: docs/index.html, dist/drc-reading-lab.html {len(standalone) // 1024} KB, dist/artifact.html {len(page) // 1024} KB")
