# Sequence hierarchy navigation — integration guide

## Baseline and strategy

Target: `ATOMIC-138/UML-Behavioral-Diagram-Stage2`, uploaded `main` archive, ZIP comment commit `fb863a23c889b526361fe18676b678b5d6852847`. Source: previously delivered `dynamic_sequence_diagrams-offline.zip`. The host is React 19 / TypeScript / Vite / Vitest with four workspaces. This contribution extends the native J&K Sequence workspace; no iframe, second SPA, second layout engine, runtime dependency, or new process-algebra parser is introduced. The J&K notation primitives, editor state operations, ordering and nesting algorithms, Pretty adapter functionality, unified Ctrl+S, Smart Open, existing conversion, and other workspaces are preserved. `src/App.tsx`, root `index.html`, `package.json`, lockfile, and all Activity/SMD/BDD engine files are unchanged.

The target's `parentId` is canonical for combined fragments, with compatibility for the earlier `parentFragmentId` alias. A reference's `targetDiagramId` resolves an existing definition. `participantBindings` is read, never calculated. The R&S converter exposes supported reachable definitions through its existing conversion and layout routine. Existing reference row geometry is kept; old diagrams without definitions stay placeholders. Browser save preserves the native `dsd:layout:` convention; child views use `dsd:view:` with occurrence path and per-window token. Popup URLs use their own `#dsd-view=` fragment, not R&S's `?converted=` token. Portable JSON works if popup or storage is blocked.

## Apply to your clone (recommended: patch)

1. Download `sequence_navigation_integration.patch` outside your clone (e.g. in the parent directory). Open a terminal in the professor's local clone. Check the current branch/commit and ensure it is clean: `git status --short`, `git branch --show-current`, `git rev-parse HEAD`. If the current branch is not the instructor-approved branch, switch to that branch first. This patch was made against the ZIP commit above. If the target has advanced, review conflicts instead of forcing an overwrite.
2. Create a contribution branch: `git switch -c feature/sequence-hierarchy-navigation`.
3. From the repository root, use `git apply --check ../sequence_navigation_integration.patch`. If the check succeeds, use `git apply ../sequence_navigation_integration.patch`. On Windows PowerShell forward slashes in this relative path also work. If you store the patch elsewhere, use that exact path. If the check fails, do not apply the overlay blindly; reconcile changes against the latest target source.
4. Alternatively extract `sequence_navigation_files.zip` into a temporary folder and copy its files into the clone, retaining directory paths. The manifest marks each new/existing file. Do not replace unrelated files. Do not apply both patch and overlay.
5. `npm ci` (Node.js 18+ per target README; use Node 22 LTS if available). Then run `npm run typecheck`, `npm test`, and `npm run build`. The dependency lockfile is unchanged. The full suite and production build must pass on your machine before submission.
6. `npm run dev`; open the URL printed by Vite (usually http://localhost:5173/). Click **Sequence Diagram** and choose **8. Hierarchical Order Navigation (ref, alt, par)**. Click **Fit to View**. This unified application follows the professor's Vite convention; its root HTML is not a standalone direct-file editor. The earlier offline ZIP remains separate, unchanged and usable for direct-file demonstrations.
7. Inspect `git status --short` and `git diff --stat`. Check `git diff` and all new files against the manifest. Complete the browser checklist below. Stage only the manifest files (or use `git add -A` only if the working tree was clean and contains no unrelated changes), then `git commit -m "Integrate hierarchical sequence diagram navigation"` and `git push -u origin feature/sequence-hierarchy-navigation`. Open a PR targeting the instructor-approved branch. If you lack push permissions, follow the professor's fork/contribution workflow. No push or PR has been performed by the assistant.

## Manual acceptance checklist (all 18 assignment tests)

Use preset 8. Right-click an actual visible frame border, not empty space. Use Fit to View and zoom/pan to bring small nested boundaries into view. On the host toolbar Save JSON is the existing export command; Ctrl+S also downloads the active workspace JSON.

| # | Check | Expected result |
|---|---|---|
| 1 | Right-click ProcessPayment frame border | Interaction Display menu; empty canvas keeps existing creation menu |
| 2 | Collapse reference | Compact labeled ref; following message coordinates unchanged |
| 3 | Collapse alt and par | Each retains its own operator label |
| 4 | Expand | Original geometry and content restored |
| 5 | Fade Contents | Same frame dimensions, faint internal content |
| 6 | Hide Contents | Same frame dimensions, internal content absent |
| 7 | Show Normally | Original appearance |
| 8 | Collapse then Expand Compactly | Smaller recursive diagram within frame |
| 9 | Zoom into compact reference | Small labels enlarge; nested frame can be targeted |
| 10 | Wheel up/down | Smooth cursor-centered viewport zoom |
| 11 | Ctrl+Plus / Ctrl+Minus with canvas focus | Diagram zoom changes, not browser UI |
| 12 | Drag empty canvas | Diagram pans; existing lifeline/message dragging still works |
| 13 | Focus canvas; press 1, 2, 3 | Root only, one subordinate level, two subordinate levels visible respectively |
| 14 | Change depth while zoomed | Zoom and pan unchanged; zoom does not change depth |
| 15 | Open ProcessPayment in New Window | Same unified editor opens target; original remains; independent viewport |
| 16 | Check Show External Context | Referenced from ProcessOrder, supplied participant mappings only |
| 17 | Uncheck Show External Context | Parent info hidden without changing model |
| 18 | Save to Browser; reload; reopen preset or saved layout; Save JSON and Smart Open | Geometry, per-frame modes, viewport, depth and context restored; child saves do not overwrite root |

Additional manual checks: switch tabs while a Sequence menu is open (menu closes); type digits in an input (depth unchanged); use existing lifeline/message/operand dragging, Pretty imports, conversion and Ctrl+S; check State Machine, Activity and BDD tabs; open the two example JSON files under `docs/sequence-navigation/examples/` through Smart Open. The source preset is `src/sequence/shared/hierarchy-order.json`. Test missing/circular references, popup denial and storage denial. Popup denial downloads a portable child-view JSON; open the unified app in another window and Smart Open it. Save to Browser denial downloads native JSON. The child URL holds a local snapshot, not a new behavioral definition; there is no live synchronization.

Optional browser acceptance: after `npm run build`, install the optional browser tooling without modifying the lockfile: `npm install --no-save --package-lock=false playwright-core`. On Windows with Microsoft Edge installed run `node tests/browser/sequence-navigation.mjs`. This follows the repository's existing preview-based browser tests; `O3_BROWSER_CHANNEL=chrome` (set via `$env:O3_BROWSER_CHANNEL='chrome'` in PowerShell) selects Chrome instead. Also run existing `tests/browser/stage2-regression.mjs` and `tests/browser/rs-conversion.mjs` as appropriate. This newly supplied browser script has been syntax-checked but not executed against the production React app here.

## Verification and remaining limitations

- 16 focused hierarchy tests passed when run via Node's native runner with only the Vitest `test` import temporarily replaced. The shipped suite uses Vitest. The checks include all display modes, hierarchy-depth independence, explicit parent IDs, recursive references, geometry preservation, supplied bindings, child snapshot/geometry restoration, portable URL and native JSON round-trip and all three Pretty inputs.
- All eight preset layouts rendered to SVG. The seven original presets have identical lifeline, message, combined-fragment, reference geometry, note and activation data to the uploaded target baseline. A real R&S named-reference conversion preserved its reference-row clearance and produced the named child definition; Smart Open dispatch was checked. A focused global TypeScript check of the converter, model and declarations passed.
- Actual Chromium DOM interactions passed in an in-memory test harness using the integrated Sequence editor modules and host CSS: frame menus, all modes, child launch callback, keyboard depth and zoom, wheel and panning, and unchanged original diagram geometry. This harness did not mount the React shell, open actual child browser windows or verify real browser storage/downloads.
- Full dependency installation was blocked: `npm ci --offline` reported `ENOTCACHED` for `yallist`; an online attempt timed out. Full Vitest regression suite, React typecheck, Vite production build and browser acceptance remain unverified. Do not claim they passed until run locally. No changes made to npm dependencies.
- The existing R&S conversion restrictions remain (e.g. conversion currently refuses a reference placed within a combined fragment). Imported models with explicit reference membership are supported; no parser/PA conversion algorithms or new layout algorithm were developed. Some converted reference rows are only 56 px high; their expanded contents can be very small. Zoom, open a separate window, or explicitly resize an expanded frame; navigation does not move later messages. Older or unsupported definitions remain placeholders and cannot open a child view. No inferred participant bindings; external context only displays actual supplied values. Compact fragment contents are navigable but are not drag-edited until expanded normally. Child windows allow local geometry changes, not behavioral creation/deletion or cross-diagram conversion; the root retains original editing/PA behavior. Browser popup permission, URL limits and localStorage quota remain browser-controlled. Unified direct-file access is not provided by this patch because the host requires its existing build/runtime.

See `FILE_MANIFEST.md` for exact paths and `VERIFICATION.txt` for recorded checks. The existing repository `INTEGRATION_REPORT.md` documents historical target baseline testing, not results for this patch.
