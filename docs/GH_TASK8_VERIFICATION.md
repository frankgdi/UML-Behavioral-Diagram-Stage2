# Task 8 — Consolidation of Testing and Verification Infrastructure (Groups G & H)

## Scope and approach

The task is to consolidate verification, not to replace any editor's algorithms. The reference baseline is the classroom Stage 2 repository at `90387074e0f9d1abf619c95be511e400aea4728e` (retrieved 14 December 2026). Its **48 Vitest files / 551 cases** passed before changes. All are retained, including their assertions, along with the original browser and Python verification scripts. The new contract suites compare real native implementations using the same inputs and independent expected outcomes. Shared production parsing and metadata propagation are extended; native layouts and editor rules remain separate.

The separate earlier GH navigation implementation is not copied over the classroom's subsequent I&P hierarchy implementation: their persisted schemas differ. The earlier fork history is retained. This branch starts at the classroom baseline so other teams can merge the verification work and parser changes.

## Redundancy review — 14 December

- All browser stages now use one production preview per full run. Each JS suite still launches an isolated browser so state cannot leak between suites. Direct execution still starts and closes its own preview. The common browser helper owns download listeners, native JSON export, Smart Open and browser-entry selection.
- The editor rendering suites now share the real canvas setup, handlers and assertions. Previously repeated collapse and bend-handle checks now exercise two different paths: an in-memory edit and the same diagram after export and reopen. Both must hide redirected handles and inaccessible hit targets.
- The metrics and integration suites read one benchmark registry, with fresh copies per consumer. They independently check import correctness and optimized layout quality; these are not duplicate assertions.
- The syntax and semantic adapters now share one typed fragment payload builder. The builder copies filter arrays so changes in one conversion cannot alter its sibling or the input AST.
- PrettySD and the shared parser use one exact loop comparator. Previously PrettySD rounded 9007199254740993 down to 9007199254740992 and accepted reversed bounds. Seven generated cases check 63 ordered pairs around powers of two against an independent integer oracle. Four cases failed before the fix. These checks are included in the 42 below, not counted again.
- Sequence layout and SVG rendering now use the same guard formatting and lifeline width rules. The original renderer exports remain available. Both region adapters reuse RegionAttributeData and copy deferred event lists rather than leaking mutable AST references.
- A one-off comparison with e6ff148 found two groups of matching function bodies in src before these changes and none after. Scope: tracked JS/TS/JSX/TSX block-bodied functions printed with the TypeScript printer, comments removed, whitespace collapsed and at least 200 characters. This does not exclude shorter duplicates, renamed variables, or equivalent algorithms. The header width routines differed by a constant and were identified separately.
- Native editor rules and parser expectations stay separate where behavior differs. No production algorithm was replaced by a test helper.

## One verification entry point

Requirements: Node.js 20+ and npm for core; Python 3 with Playwright plus Chromium for full browser tests. From the repository root:

```bash
npm ci
npm run verify:core
```

For **all** verification including real browser interaction:

```bash
npx playwright-core install chromium
python -m pip install playwright==1.62.0
npm run verify

# Additional engines (Linux; PowerShell: set $env:GH_BROWSER before npm run verify)
npx playwright-core install --with-deps firefox webkit
python -m playwright install webkit
GH_BROWSER=firefox npm run verify
GH_BROWSER=webkit npm run verify
```

GitHub Actions runs a separate full job and uploads separate results per engine. WebKit requires the companion build for each Playwright driver: the Python and Node protocols differ. These headless runs are not hardware or Safari certification.

On Linux, if system libraries are missing, use `npx playwright-core install --with-deps chromium`. If a compatible Chrome/Chromium or Edge is installed, set `CHROME_PATH` to its executable instead of downloading Chromium. Example PowerShell: `$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"`. The same binary is then used by JavaScript and Python. Set `PYTHON` if Python is not on PATH (on Windows defaults to `python`, on Unix to `python3`). The previous `O3_BROWSER_CHANNEL` override remains available for JS browser scripts; for cross-language validation prefer `CHROME_PATH`.

- `npm test`: previous Vitest entry point, now includes the GH suites.
- `npm run test:contract`: the cross-editor and verification-policy contracts.
- `npm run test:mutation`: run eleven targeted mutations in an isolated copy.
- `npm run test:coverage`: run the Vitest suite with V8 coverage; no browser required.
- `npm run verify:core`: typecheck, every Vitest case, production build; mutation and browser suites explicitly marked **skipped**, not passed.
- `npm run verify`: the core stages with V8 coverage, targeted mutation testing, all existing browser checks, new GH browser round trip, and I&P's Python Activity hierarchy check. A failed requested stage returns nonzero. A missing browser/Python dependency is a failure, not a silent skip.
- `python scripts/run_checks.py`: existing groupctl worktree bootstrap, delegates to the same core runner.
- Each run writes `verification-results/<UTC-run-id>/summary.json`, `summary.md`, Vitest JSON, stage logs, and browser screenshots where enabled. Output is .gitignored; attach it when handing off bugs. The full run is suitable as a CI command after installing test dependencies.

## What prevents false positives

- **Discovery:** every top-level `.mjs` in `tests/browser` except `support.mjs` is run. Missing required suites fail verification. Vitest disallows focused runs; empty, skipped, failed and incomplete reports fail the gate. Core mode deliberately excludes browser and mutation stages.
- **Persistence:** before both browser restore and Smart Open, each editor must display a demonstrably different document. The test compares native JSON and rendered SVG bounding boxes/transforms after reopening. It checks SD references, definitions and navigation as well as AD nested frames. Activity rollback requires the original node, all frames and a protection notice together.
- **Graph invariants:** 16 deterministic combinations of shortcuts, feedback and duplicate endpoint pairs are exercised across all three editors, twice per graph. Failures report the reproducible mask. The checks verify the intended move, coordinates, node identity and edge multiplicity.
- **Conversion:** verify actual execution links rather than relying solely on serialized order. Check sequence sender, receiver, time ordering, labels and a named child after an edit and reopen.
- **Fault injection:** a clean baseline of 104 cases precedes eleven isolated mutations. Each must fail an expected assertion with unchanged test discovery. A crash, timeout, collection error or changed target is not a detection. This is a focused smoke test, not a full mutation score.

## Tested features and comparative evidence

| Area | Common cases / reference evidence | Native rules preserved |
| --- | --- | --- |
| Parsing (Task 1) | Three parser entry points x 10 valid + 4 malformed inputs; plus 4 specialized capability cases (46), plus 42 fragment and lexer checks | Shared named-equation parser, diagnostic spans and SMD region attributes; PrettyAD fork/join; PrettySD fragment/guard syntax. Common structure includes identifiers, order, branch and terminal symbols. |
| Layout and routing (Task 2) | Same 4 directed topologies (linear, diamond, feedback, crossing) for all three engines; endpoint preservation, finite coordinates, SMD overlap and AD/SD native route/ordering checks | SMD graph layout, AD lane-aware layout, SD lifeline x / message time y. Compare semantic invariants, not pixel equality across different diagram types. |
| Hierarchy (Task 3) | SMD nested collapse / expand / save, AD nested membership and validation, SD nested fragment containment; same disconnected SMD/AD membership proposal rejected (4 cases) | Submachine region ownership, subactivity membership, sequence fragment containment remain independent. |
| Editing (Task 4) | Same 4 graphs x 3 native editors: move nodes/lifelines/messages; geometry changes, topology preserved, round trip retained (12 cases, with 12 layout cases above) | Existing UI suites additionally exercise drag, undo, hierarchy modification drafts, constraint rejections and view operations. |
| File / persistence (Task 5) | JSON native round trips and Smart Open type; new browser suite tests all three actual tabs, isolated localStorage, reload, reopen, cross-tab Smart Open; includes nested AD | Preserve each editor's native file format, geometry and hierarchy, not just generic graph properties. |
| Rendering (Task 6) | Existing stage2-regression verifies actual SVG export, SMD hierarchy visualization, zoom/fit, print/PDF path; O3 and IP verify boundary hit/highlight and nesting | Compare structural output and interaction; no claim of pixel-identical rendering or exhaustive visual accuracy. |
| Conversion (Task 7) | All six source/target directions x strict order, termination, continuation, unsupported object flow, malformed source (30); native edit, save, reopen, reverse conversion and context preservation | Explicit stop vs continuation semantics retained; unsupported conversion fails rather than silently dropping object flows. |
| Shared infrastructure | Existing BDD, file contract, unified workspace, keyboard, R&S conversion preview and fallback, rendering, serialization, validation tests | BDD is preserved but not a fourth behavioral conversion target. |

### Comparison before replacement

The three parser engines run identical 14 inputs against canonical expected AST structure, independent of one another. Three editors receive the same four directed graph fixtures and must independently preserve vertices, edges, geometry after user edits and round trips; the sequence adapter interprets vertices as lifelines and edges as messages, not state transitions. SMD and AD also receive the same illegal disconnected membership case. These are reusable conditions for a replacement implementation: add another adapter, run the same cases, and retain the specialized tests before replacing the old one.

The evidence supports keeping the common parser's named equations and diagnostics, AD's fork/join, SD's native guarded fragments, and diagram-specific hierarchy validation. It does **not** establish a globally best layout algorithm; each editor's geometry has different meaning. Do not use the contract adapter as a substitute for consolidation of genuinely common production components.

## Known limitations and findings

1. **Shared parser parity:** The shared parser now preserves the guard in `(opt[ready]: a . C)`. Contracts compare all eight PrettySD header families (neg, assert, opt, break, loop, critical, ignore, consider), including bounds, filters, Unicode, quoted delimiters and nested guards. AD need not parse SD-only syntax or SD parse AD fork/join. Recognizing a fragment does not imply a lossless AD/SMD translation: unsupported conversions must report diagnostics and emit no output.
2. AD native reopening normalizes fractional node positions to rounded integer coordinates; the conversion contract respects that existing behavior. This first appeared as six overly strict numeric assertions. Integer edit round trips are checked exactly; subpixel layout preservation is not guaranteed. The conversion tests still check interaction IDs and metadata independently.
3. The baseline production build emits a non-blocking Vite large chunk warning. No editor runtime failures were detected in the exercised cases.
4. Not exhaustive: arbitrary operator combinations and nesting, every UML/SysML construct, diagram equivalence, large graph performance, pixel/print fidelity, storage failures, mobile devices, real Safari, multi-user races, third-party APIs and unsupported hierarchy/object flow conversions.
5. The task compares current implementations; consolidation changes by other groups after the reference commit are not included in this run. No claim of complete system verification.

## Coordination and handoff

- Owners of Tasks 1–7 should run `npm run verify:core` before and after replacing their components; run `npm run verify` before merging. Retain native-specific capabilities, and add an adapter for alternative implementations before removing the old one.
- Report a failure with the component, exact fixture/input, expected/actual output, run ID and summary/log. Parser owners should review the shared grammar extension; layout and persistence owners should agree on AD fractional coordinate normalization; conversion owners must keep explicit rejection tests until semantic support exists.
- Review the shared parser and the I&P browser harness before merging. This document provides coordination contracts and handoff instructions; it does not claim that other groups have approved them.

## Execution evidence (14 December 2026, after refactoring)

Reference baseline: 551/551 Vitest cases (48 files), run from a separate classroom checkout.
New automated contracts: 46 parser + 42 fragment/lexer + 31 native editor + 31 conversion + 2 shared projection + 8 runner policy = **160**.
Full verification results: **711/711 Vitest cases (54 files)**, zero failed or skipped; TypeScript check and production build passed.

| Browser verification stage | Result |
| --- | --- |
| Existing Stage 2 editor regression | PASS — combined menu and print/PDF path; SMD, SD and AD persistence, interactions and SVG |
| Existing O1/O3 modification | PASS — boundary hits, eligibility, geometry, accept/reject, nesting and reopen |
| Existing R&S conversion preview | PASS — both popup fallback modes |
| Sequence navigation | PASS — display modes, nested references, pan/zoom, child windows and saved navigation |
| New GH native round trip | PASS — all three editor tabs, browser reload/storage isolation and Smart Open |
| Existing I&P Activity hierarchy | PASS — 23/23 individual checks |

Eleven injected defects were detected. Eight target loss of four header fields, shared filter references, and three incorrect loop comparisons. The original three cover Activity JSON routed to Sequence, a single unsupported object flow silently accepted, and Sequence fragment loss on export. No original files were mutated. Vitest V8 coverage was 72.64% of lines and 84.44% of branches in the reported files. This excludes browser execution and is not a measure of UML semantic completeness. UI checks compare selected geometry, not pixel-perfect images.

In the local Chromium run, all ten stages passed, including all six browser suites, on Linux, Node 24.24.0, Python 3.12.16, headless Chromium 158.0.8127.0. Actual generated summary data is in [GH_TASK8_RUN.json](GH_TASK8_RUN.json). Run the full command above to produce fresh evidence and screenshots in the local results directory.

## Large diagram regression checks after 3e44004

The local Windows run passed 715/715 Vitest cases in 54 files, TypeScript checking and the production build. Browser and mutation results above refer to the earlier run.

Run the focused checks with `npm run test:contract`. Each native editor lays out, edits, saves and reloads a 128-vertex chain. Both sides of the endpoint comparison now sort by edge ID so e10 and e2 have consistent ordering. A separate sequence case checks the vertical boundaries of 256 fragments among 2,048 messages, including both adjacent messages outside each fragment.

The sequence membership index visits each distinct message ID per generated fragment instead of scanning every fragment for every message. This change targets index construction only. These tests check correctness at scale and do not establish a rendering time limit.
