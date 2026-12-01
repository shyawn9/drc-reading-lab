#!/usr/bin/env python3
"""Bundle index.html + src/*.js into single-file pages in dist/.

  dist/drc-reading-lab.html  — standalone: double-click to open (needs internet for Three.js)
  dist/artifact.html         — same page without the <html>/<head> wrapper, for publishing as an Artifact

Run from the project folder:  python3 tools/build.py
"""
import pathlib, re

ROOT = pathlib.Path(__file__).resolve().parent.parent
src = lambda p: (ROOT / p).read_text()

app = src("src/app.js")
three_imports = [l for l in app.splitlines() if l.startswith("import ") and "three" in l]
app_body = "\n".join(l for l in app.splitlines() if not l.startswith("import "))
strip_exports = lambda s: re.sub(r"^export (const|class|function) ", r"\1 ", s, flags=re.M)
bundle = "\n".join(three_imports) + "\n" + strip_exports(src("src/data.js")) + "\n" + strip_exports(src("src/drc.js")) + "\n" + app_body
assert "</script" not in bundle

page = src("index.html").replace('<script type="module" src="src/app.js"></script>', "<script type=\"module\">\n" + bundle + "\n</script>")
dist = ROOT / "dist"; dist.mkdir(exist_ok=True)
(dist / "artifact.html").write_text(page)
standalone = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
              '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
              + page.replace("<div id=\"app\">", "</head>\n<body>\n<div id=\"app\">", 1) + "\n</body>\n</html>\n")
(dist / "drc-reading-lab.html").write_text(standalone)
print(f"dist/drc-reading-lab.html {len(standalone) // 1024} KB, dist/artifact.html {len(page) // 1024} KB")
