#!/usr/bin/env python3
"""
Wireframe screenshots: one overview plus five quadrant shots per SVG.

Replaces the homegrown screenshot-wireframes.py that was deleted with the old
docs/design/wireframes/ pipeline (bb940c8a). That tool drove the hand-made
index.html viewer, which no longer exists, so this one loads each SVG straight
from a small local web server. (A file:// URL is not enough: Chromium refuses
the <use href="includes/..."> references that every wireframe relies on.)

Usage (from the repo root):
    python3 .specify/extensions/wireframe/scripts/screenshots.py --all
    python3 .specify/extensions/wireframe/scripts/screenshots.py --feature 003
    python3 .specify/extensions/wireframe/scripts/screenshots.py --svg 003:01
    python3 .specify/extensions/wireframe/scripts/screenshots.py          # feature named by the git branch

Needs Python 3.9+ with `playwright` and a Chromium it can launch. The Docker
recipe is in .claude/skills/speckit-wireframe-screenshots/SKILL.md.

Output, per wireframe (the folder is gitignored by the repo's `screenshots/` rule):
    features/<cat>/<NNN-name>/wireframes/screenshots/<svg-name>/
        overview.png          full 1920x1080 canvas
        quadrant-center.png   centre region, 2x
        quadrant-tl.png       top-left region, 2x
        quadrant-tr.png       top-right region, 2x
        quadrant-bl.png       bottom-left region, 2x
        quadrant-br.png       bottom-right region, 2x
        manifest.json         paths and metadata
    features/<cat>/<NNN-name>/wireframes/screenshots/summary.json

Exit codes: 0 all captured, 1 at least one SVG failed, 2 bad arguments or no
SVGs found, 3 playwright is not installed.
"""

import argparse
import functools
import http.server
import json
import re
import subprocess
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path

CANVAS_W, CANVAS_H = 1920, 1080
# Each quadrant is a 960x540 region of the canvas, shot at 2x so it comes out 1920x1080.
QUADRANTS = {
    "tl": (0, 0),
    "tr": (960, 0),
    "bl": (0, 540),
    "br": (960, 540),
    "center": (480, 270),
}
QUAD_W, QUAD_H = 960, 540


def find_repo_root() -> Path:
    for candidate in (Path.cwd(), *Path.cwd().parents):
        if (candidate / "features").is_dir() and (candidate / ".specify").is_dir():
            return candidate
    sys.exit("ERROR: run this from inside the repo (needs features/ and .specify/)")


def wireframe_svgs(feature_dir: Path):
    """Top-level SVGs of one feature. includes/ holds shared chrome, not wireframes."""
    return sorted((feature_dir / "wireframes").glob("*.svg"))


def all_feature_dirs(root: Path):
    return sorted(p.parent for p in (root / "features").glob("*/*/wireframes") if p.is_dir())


def feature_from_branch(root: Path):
    try:
        branch = subprocess.run(
            ["git", "-C", str(root), "rev-parse", "--abbrev-ref", "HEAD"],
            capture_output=True, text=True, check=True,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return None
    m = re.match(r"(\d{3})-", branch)
    return m.group(1) if m else None


def feature_matching(root: Path, number: str):
    number = number.zfill(3)
    return [d for d in all_feature_dirs(root) if d.name.startswith(number + "-")]


def select_svgs(root: Path, args):
    """Return a list of (feature_dir, svg_path)."""
    if args.svg:
        m = re.fullmatch(r"(\d{1,3}):(\d{1,2})", args.svg)
        if not m:
            sys.exit("ERROR: --svg wants NNN:NN, for example 003:01")
        feature, index = m.group(1), m.group(2).zfill(2)
        picked = []
        for fdir in feature_matching(root, feature):
            picked += [(fdir, s) for s in wireframe_svgs(fdir) if s.name.startswith(index + "-")]
        return picked
    if args.all:
        return [(d, s) for d in all_feature_dirs(root) for s in wireframe_svgs(d)]
    number = args.feature or feature_from_branch(root)
    if not number:
        sys.exit("ERROR: no feature given and the git branch does not start with NNN-. Use --all, --feature NNN or --svg NNN:NN")
    return [(d, s) for d in feature_matching(root, number) for s in wireframe_svgs(d)]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def start_server(root: Path):
    handler = functools.partial(QuietHandler, directory=str(root))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def capture(page, base_url: str, root: Path, svg: Path, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    rel = svg.relative_to(root).as_posix()
    resp = page.goto(f"{base_url}/{rel}", wait_until="load")
    if resp is None or resp.status != 200:
        raise RuntimeError(f"server answered {getattr(resp, 'status', None)} for {rel}")
    # The SVG is the whole document. Pin it to the canvas so every shot has the same frame.
    page.evaluate(
        """([w, h]) => {
            const s = document.documentElement;
            s.setAttribute('width', w);
            s.setAttribute('height', h);
            document.body && (document.body.style.margin = '0');
        }""",
        [CANVAS_W, CANVAS_H],
    )
    page.wait_for_timeout(200)
    shots = {}
    overview = out_dir / "overview.png"
    page.screenshot(path=str(overview), scale="css", clip={"x": 0, "y": 0, "width": CANVAS_W, "height": CANVAS_H})
    shots["overview"] = overview.name
    for name, (x, y) in QUADRANTS.items():
        path = out_dir / f"quadrant-{name}.png"
        page.screenshot(path=str(path), scale="device", clip={"x": x, "y": y, "width": QUAD_W, "height": QUAD_H})
        shots[f"quadrant_{name}"] = path.name
    manifest = {
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "svg": rel,
        "screenshots": shots,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return {"svg": rel, "output_dir": out_dir.relative_to(root).as_posix(), "screenshots": len(shots), "error": None}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    group = ap.add_mutually_exclusive_group()
    group.add_argument("--all", action="store_true", help="every wireframe in every feature")
    group.add_argument("--feature", metavar="NNN", help="one feature, by its number")
    group.add_argument("--svg", metavar="NNN:NN", help="one wireframe, for example 003:01")
    args = ap.parse_args()

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print("ERROR: playwright is not installed. See .claude/skills/speckit-wireframe-screenshots/SKILL.md", file=sys.stderr)
        return 3

    root = find_repo_root()
    selected = select_svgs(root, args)
    if not selected:
        print("ERROR: no wireframe SVGs matched", file=sys.stderr)
        return 2

    server = start_server(root)
    base_url = f"http://127.0.0.1:{server.server_address[1]}"
    results = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(
                viewport={"width": CANVAS_W, "height": CANVAS_H}, device_scale_factor=2
            )
            page = context.new_page()
            for fdir, svg in selected:
                out_dir = fdir / "wireframes" / "screenshots" / svg.stem
                try:
                    result = capture(page, base_url, root, svg, out_dir)
                    print(f"OK    {result['svg']}  ({result['screenshots']} shots)")
                except Exception as exc:  # one bad SVG must not hide the rest
                    result = {"svg": svg.relative_to(root).as_posix(), "output_dir": None, "screenshots": 0, "error": str(exc)}
                    print(f"FAIL  {result['svg']}: {exc}", file=sys.stderr)
                results.append((fdir, result))
            browser.close()
    finally:
        server.shutdown()

    for fdir in sorted({f for f, _ in results}):
        mine = [r for f, r in results if f == fdir]
        summary = fdir / "wireframes" / "screenshots" / "summary.json"
        summary.parent.mkdir(parents=True, exist_ok=True)
        summary.write_text(
            json.dumps(
                {"generated": datetime.now(timezone.utc).isoformat(timespec="seconds"), "feature": fdir.name, "results": mine},
                indent=2,
            )
            + "\n"
        )

    failed = [r for _, r in results if r["error"]]
    total = sum(r["screenshots"] for _, r in results)
    print(f"\n{len(results) - len(failed)} of {len(results)} wireframes captured, {total} screenshots, {len(failed)} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
