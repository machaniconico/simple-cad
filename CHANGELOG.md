# Changelog

All notable user-visible changes, release operation updates, and import/export compatibility notes are recorded here.

Keep entries concise, verifiable, and focused on what changed for users or operators. Before publishing a release, move the relevant items from `Unreleased` into a versioned heading and use them as the release notes source.

## Unreleased

### Added

- Numeric entry while drawing: with the line, polyline, rectangle, or circle tool, typing a digit (or `@ . - +`) opens a small input near the cursor. First point `x,y`; next line/polyline point as `length` (along the cursor direction), `length<angle` (degrees counter-clockwise, 0 = right, 90 = visually up), `@dx,dy` (relative), or `x,y` (absolute); rectangle `w,h` (signed from the first corner); circle `r`. Enter commits (polylines continue, `c` then Enter closes — while a polyline is in progress `C` opens the input instead of switching to the circle tool — empty Enter finishes; typed points never auto-close; spaces are allowed only around `,` `<` `@`); a `123` status-bar button opens the input for touch; starting Measure, Mirror, Offset, Trim, or another pick mode cancels an unfinished drawing, Escape cancels the typed value and a second Escape cancels drawing; invalid input shows an inline error without changes; full-width (IME) input is accepted and Enter during IME composition is ignored; never opens with the select tool, in other inputs, or while a dialog is open; one undo step per shape. After a typed first point, a click also sets the end point.
- Ortho mode (`F8` or the "直交モード" checkbox, `直交` in the status bar): constrains line and polyline points and drag-moves to horizontal/vertical from the previous point; holding Shift suspends it (lines keep the 45 degree Shift constraint). Saved per device in localStorage (`simplecad.ortho.v1`), not in drawings.
- Measure (`📏 測定` in the edit tools / `Shift+M`): click two points (with snaps) to show distance, ΔX, ΔY, and angle (counter-clockwise, 0 = right) in the status bar and a notice with a temporary overlay; creates no shapes; Escape exits.
- Trim (property panel `✂ トリム` / `X`) and Extend (`⇥ 延長` / `W`) tools: click the part of a line, arc, circle, or polyline to remove it up to the nearest intersections with other visible shapes (lines split in two, circles become arcs, polylines split and closed ones open), or click near the end of a line, open polyline, or arc to extend it to the next visible shape (arcs along their circle). Locked shapes still act as cutting edges but are not edited; no intersection shows a notice with no change; one undo step per click; the tool stays active until Escape.
- Fillet (`◠ 丸め` / `N`) and Chamfer (`◿ 面取` / `K`): enter a radius or distance (remembered per tool, 0 makes a sharp corner), then click two lines on the sides to keep; both lines are trimmed or extended to the tangent points and an arc or a bevel line is added (any angle). Parallel lines and a radius or distance too large for the lines show a notice with no change; one undo step.
- Mirror (selection action `⇋ ミラー` / `I` key): pick two axis points on the canvas with snaps and a live preview (Shift locks the axis to 45 degree steps, Escape cancels without changes); "元を残す" (keep original, default on) adds mirrored copies, off replaces the originals. Handles every shape type including rotated rectangles/ellipses, arcs (true mirrored sweep), dimensions (value unchanged), and groups; text keeps its readable orientation and images move without flipping their pixels; locked shapes/layers are untouched; one undo step.
- Offset (selection action `⫽ オフセット`) for a single line, circle, arc, rectangle, or open/closed polyline: enter a distance (validated, inline error), then click the side; creates a parallel/concentric/grown shape that inherits style and layer, with miter-joined polylines (sharp corners bevelled beyond a 4x miter), an error notice when a radius or rectangle would collapse or the input polyline crosses itself, open polylines whose last point equals the first offset as closed shapes, and one undo step.
- Keyboard shortcuts `Ctrl/Cmd+S` (save project JSON) and `Ctrl/Cmd+O` (open project JSON), listed in the help dialog.
- Net (unfolded pattern) generator: glue tabs for box, cylinder, and cone; cone sector drawn as a native arc; cylinder diameter, cone slant length, and sector angle annotations; inline validation errors, Enter to submit, a single undo step per generated net, a 1 mm minimum dimension, cone tabs sized to the widest width (1 mm or more, up to the requested width) that geometrically fits the sector gap with 0.2 degree clearance (triangular when the trapezoid's outer edge would vanish; skipped with a notice when even 1 mm does not fit), no zero-length lines in generated nets, consistent fold/cut lines for box dimensions with fractional values, and DXF ARC start/end angles normalized to [0, 360) with extra decimals when rounding would collapse a near-0 or near-360 degree sweep (exported as CIRCLE for a full 360 degree sweep, e.g. an imported 0 to 360 degree ARC, or when even 10 decimals cannot separate a near-360 degree sweep).
- Commercial-readiness repository gates for CI, CodeQL, Dependabot, documentation links, accessibility, visual layout, PWA behavior, and static asset size budgets.
- Public support, security, privacy, contribution, and release-operation documentation.
- Explicit `UNLICENSED` package metadata and all-rights-reserved `LICENSE` notice for source and release assets.
- Third-party dependency notice file and drift check for locked development/test packages.
- GitHub Actions hardening checks for explicit permissions, concurrency, and timeouts on CI, CodeQL, and Dependabot auto-merge workflows.
- CODEOWNERS review ownership for app, workflow, policy, release, and verification changes.
- In-app support diagnostics now report a short diagnostics ID, include that ID in copy/save completion notices and saved diagnostics filenames, stable diagnostics format/schema version, capture time, display environment, app URL protocol, secure-context status, Service Worker controller/update/registration state and last registration failure name/message, last support diagnostics copy failure kind/name/message, last fullscreen enter/exit failure kind/name/message, last download failure kind/name/message, last file read/import failure kind/name/message, last print preparation/start failure name/message, browser storage quota estimates and last estimate failure kind/name/message, persistent storage status and last persistence request/status failure kind/name/message, localStorage write-probe status, localStorage/autosave availability, SimpleCAD storage footprint and last footprint scan failure kind/name/message, autosave size, save timestamps, backup count, last autosave failure time/name/message, quarantine state, and pending save-failure state without including drawing data; the help dialog can copy diagnostics, save text or JSON diagnostics, request persistent browser storage when supported, defensively render malformed diagnostic snapshots, save only known diagnostic fields, validate diagnostic IDs and generated-at timestamps even when browser Date serialization/getTime/now/construction or random-token APIs are degraded, recover project/autosave timestamps, PDF metadata dates, autosave recovery metadata, and save/export filenames under degraded or unavailable Date APIs, strictly validate autosave recovery timestamps, and normalize known diagnostic field types and lengths without trusting inherited diagnostic/prototype fields or a polluted hasOwnProperty before startup or at runtime.
- Dependency Review workflow for pull requests, covering runtime/development dependency vulnerabilities and allowed licenses.
- Public Smoke workflow for scheduled/manual checks of the deployed GitHub Pages app shell and policy assets.
- Branch protection guide for required reviews, CODEOWNERS, and required status checks on `main`.
- Autosave recovery now keeps up to three valid backup generations and can fall back past a corrupted latest backup.
- JSON project saves now use millisecond timestamped filenames to reduce accidental overwrite of manual backups.
- Project JSON now records the app name, app version, public URL, and save timestamp for support traceability.
- SVG, PNG, DXF, and PDF exports now include non-rendered provenance metadata for support traceability.
- SVG, PNG, DXF, and PDF exports now use millisecond timestamped filenames to reduce accidental overwrites.

### Changed

- While a modal dialog (net, array, help) is open, drawing shortcuts such as Delete, arrow keys, and Ctrl+Z/Y/C/X/V/D/A/G no longer modify the drawing; Escape closes the dialog; Ctrl/Cmd+S and Ctrl/Cmd+O neither save/open nor trigger the browser's Save/Open, even with focus inside the dialog, and Enter during IME composition no longer submits the net dialog.
- Arcs are exported to SVG as exact path arc commands (`A`, split into pieces of 90 degrees or less, 4-decimal coordinates) instead of sampled polylines. The SVG/PDF page size and fit view now cover only the swept part of an arc; editing (handles, resize, move snapping, rotation, marquee, alignment) still uses the full-circle bounds as before.
- SVG/PDF page size and fit view include each shape's stroke (half the stroke width × √2 for caps and rectangle corners, plus the exact miter tip at each mitered polyline join within the miter limit), so thick strokes are no longer clipped.
- SVG/PDF page size and fit view include dimension labels, so labels are no longer clipped at the page edge.
- PDF export embeds the drawing with the same margin as the PDF page, so it is now true 1:1 scale (previously shrunk by the margin mismatch).
- README release verification commands now document the full local gate expected before public deployment.

### Compatibility Notes

- No import/export format compatibility break is currently documented.

### Known Limitations

- 展開図の円錐ののりしろ幅は母線長の1/2が上限です(例: R=6, H=8 で 6 mm を指定すると 5 mm になります)。
- DXF書き出しでは、終角と始角の差が全周(2π)との差で約1e-9 rad未満のほぼ全周の円弧をCIRCLEとして書き出します。
