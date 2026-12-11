# Group G&H — Stage 2 hierarchy integration

Base: ATOMIC-138/UML-Behavioral-Diagram-Stage2 at `6a48bce`.
Source: frankgdi/Dynamic-Activity-Diagrams-GroupGH, hierarchical navigation work.

## Integration design
- Extend the existing Activity workspace and PrettyAD renderer. No duplicate editor, menu, file format, or app shell.
- Retain existing Q&T node types, pins, regions, notes, process algebra, automatic layout, JSON/SVG/PNG, undo/redo, and shared Smart Open.
- The canonical Activity v2 document retains `meta.hierarchy.activities` (stable ID -> child graph), `meta.hierarchy.rootId`, a node's `subactivityId`, optional `expandedGeometry`, and per-edge `sourceEndpoint`/`targetEndpoint`. Canonical Q&T edge `kind` is preferred; legacy GH `flowKind` is accepted.
- Recursive scene projection adjusts display boxes only. Every graph is drawn through PrettyAD. Original positions and connectivity are not altered by view commands. View modes are indexed by occurrence path, allowing shared definitions and distinct view modes.
- Existing Activity toolbar gains a hierarchy depth selector only for hierarchical documents; existing sample dropdown gains six GH samples. Keyboard shortcuts are isolated to the active Activity workspace. Focused child windows use the same app, persisted document, and separately stored view preferences.
- Inline dragging edits child-local geometry and supports undo. The existing property inspector is available for a child opened in its own window.
- Save reuses ActivityStorage; separate-window saves merge graph-level changes and keep parent preferences. Simultaneous edits of the same graph are last-saver-wins. Reopen a saved document to see the latest other-window changes.

## Quick start
```sh
npm ci
npm run dev
```
Open the displayed URL, click Activity Diagram, then choose a GH sample in the existing sample dropdown.

## Manual acceptance checklist
1. GH 1: right-click Process. Expand, Fade, Hide, Collapse, Expand compactly. Parent nodes keep original coordinates; collapse restores original action size.
2. GH 2: choose hierarchy levels 1/2/3 or focus canvas and press 1/2/3. Zoom with wheel or Ctrl +/-; pan by dragging blank space. Expand a nested action using its own context menu.
3. GH 3 and GH 4: expand and inspect decision/merge, guards, fork/join and original flow directions.
4. GH 5 and GH 6: inspect control/object edges and cross-boundary continuations; collapse and re-expand.
5. GH 6: right-click Process -> Open in new window, allow popup if necessary. Check three inbound and three outbound placeholders. Toggle External flows; zoom/pan independently. Drag a child node and save to browser; reopen in parent to see saved child layout.
6. Save JSON and use Smart Open to reopen. Compare hierarchy, geometry, edge IDs, viewport and modes. Export SVG/PNG.
7. Switch to a normal Activity sample, then Sequence and State Machine tabs; check normal editing, save, tab switching, and shortcut isolation.

## Verification
- Original Stage 2 baseline: 221 tests across 22 files.
- GH: 19 tests in `tests/integration/ghHierarchy.test.js` (six fixtures, projection, view modes, references, model round trips, PrettyAD render, actual editor DOM-contract, keyboard, popup routing, nested dragging/undo, graph-level merge and tab isolation).
- Total: 240 passing tests across 23 files; TypeScript and Vite production build pass.
- The DOM-contract tests use real Activity engine and SVG generation but are not physical browser interaction tests. Popup permission, actual SVG appearance/hit-testing, and cross-window browser storage should be checked manually on the target browser.
- Hierarchy creation/modification of membership is outside GH's assignment. Coordinate schema with Groups I/P and Q/T if their authoring implementation uses different fields. The fixtures and adapter are the concrete contract for this integration.
