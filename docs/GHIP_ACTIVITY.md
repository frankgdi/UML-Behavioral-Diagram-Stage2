# GHIP Activity Diagram — Stage 2

Base `6813f9f`, including Frank's `ec53fcb` changes. The scope is the Activity editor and projection. Shared parser compatibility, other diagram viewers, condition evaluation and runtime simulation are outside the assignment. No separate H-only rubric or required Git branch appears in the assignment.

## Reproduce

Run `npm ci`, `npm test -- --maxWorkers=4`, `npm run build`. With playwright-core available, set CHROME_PATH to Chromium and run `node tests/browser/ghip-interrupt.mjs` and `node tests/browser/ghip-demos.mjs`. For manual testing use `npm run dev` → Activity Diagram → sample selector. Source examples live in public/activity-lib/pad/examples.js.

1. Two exits, one interrupt. Select the dashed frame and change 中斷出口 from e3 to e2. Save JSON, open through Smart Open, then 程序代數 → 目前活動圖 → 建立. Compare the exported interrupt path. Geometry tests move the frame and reroute both exits programmatically.
2. Nested recovery. Fold and reopen the region, rename it and inspect the Fault pin, ordinary accept and region marker.
3. Three choices and conditional join. Edit the yes guard and joinSpec, then check the two final kinds.
4. Orders expansion and shared buffer. Rename the second output and change the region mode to stream in Model bindings. Edit weight on the object edge. The browser test edits weight and transformation on the second output and verifies the regenerated SVG.
5. Allocated partitions. Rename the first lane and move it right. Check that B1, Role, Phase and exclusions persist. Then open the Station example in Library BDD. Rebind allocation to R1, rename the part left to Renamed, and verify that the Activity tab and regenerated SVG show the new caption and that exclusions survive.

## Additional checks against pages 5 and 8

- B Nested headers renames the common parent of Sales and Warehouse, swaps their order and checks the original membership and SVG after regeneration. G keeps two nested parent identities checks an additional ancestor level. Reordering children changes the sibling order, not their parent.
- B T13 replaces two guard labels with longer strings, measures 12 node groups and two edge labels in the browser and asserts zero label-to-node and label-to-label overlaps in this fixture. This does not cover every layout or prove general pin and bolt clearance.
- G resolves object lanes uses role IDs from the usage table and a replacement name map. Live names are derived at display and export time. Standalone JSON without a matching library falls back to the stable target ID.
- Legacy parser comparisons remain in tests/process-algebra/parser/parser-comparison.test.js. The extra projection grammar is enabled in the Activity bridge.
- Outstanding UI coverage includes moving and manually rerouting both interrupt exits, whole-loop editing, reconnecting a decision input, and individual checks of all specialized action fields. The automated gesture coverage is narrower than the model tests. No assertion about all possible inputs is implied.

## Model conventions and boundaries

Use the Process Library entries in the PA selector for scoped references, interaction sites, condition triggers and structure types. The shared example LibraryExample.json in examples/group-c-libraries exercises P1 → P2. Site IDs take precedence over occurrence aliases such as i1#2. Object flow records with one explicit object.id share a buffer. Repeated identical links are coalesced. Duplicate usage IDs and ambiguous notes are rejected. An observedEdge never implies interruptExit. A region flag adds a boundary symbol without synthesizing an internal action.

Model bindings accepts scalar values and JSON arrays/objects for structured records. The source PA remains intact. activityEdits holds changed semantic fields by ID, without coordinates or routes. Replay assumes the same PA and ID generation. Topology and lane changes use fresh automatic layout. Hierarchy edits still use the existing stale-source safeguards. Structured records use structuredNodes, weak sequences require dependencies, adjacent bars use combinedBars. See tests/activity/ghip.test.js for inputs. These are local context extensions. They are not a global rewrite of every shared model.

The table distinguishes UI-verified scenarios (UI), focused model tests or incomplete UI coverage (Partial), and existing example projection checks (Smoke). UI indicates the stated scenario only. It does not certify every variant. Remaining risks include label collisions in dense layouts, edits after arbitrary PA rewrites, unsupported custom structure schemas and reopening a standalone drawing without its linked structure library. No row is inferred from the total test count.

Evidence key. G = tests/activity/ghip.test.js. P = tests/activity/processAlgebra.test.js by example title plus both layout smoke checks in tests/activity/interruptExit.test.js. B = tests/browser/ghip-demos.mjs. I = tests/activity/interruptExit.test.js and tests/browser/ghip-interrupt.mjs. R = tests/browser/stage2-regression.mjs. Code locations are relative to public/activity-lib. UI fields live in editor.js renderProps, persisted via uml-bridge.js recordChanges/applyChanges.

| # | Feature | Coverage | Projection / drawing | Reproduction and limits |
|---|---|---|---|---|
| 1 | Ordinary action | Partial | pad/builder.js interaction | G library references and occurrence sites — usageId, occurrence, label |
| 2 | Call Behavior Action | Partial | pad/builder.js interaction | G signal time operation and call bindings — behavior and argument map |
| 3 | Process reference | Partial | pad/builder.js interaction | G library references and occurrence sites — targetProcessId, open-ref dialog; cross-scope rebinding needs review |
| 4 | Send Signal Action | Partial | pad/builder.js interaction | G signal time operation and call bindings — signal, target, payload |
| 5 | Accept Event Action | Partial | pad/builder.js interaction | G nested recovery — ordinary accept, event and control flow |
| 6 | Accept Time Event Action | Partial | pad/builder.js interaction | G signal time operation and call bindings — time; timezone presentation unverified |
| 7 | Raise Exception Action | Smoke | pad/builder.js interaction | P T10 Exception handling — raise symbol; exception editing unverified |
| 8 | Operation call | Partial | pad/builder.js interaction | G library references and occurrence sites — operationRefId and local bindings |
| 9 | Action labels and parameters | Partial | pad/builder.js interaction | G signal time operation and call bindings — parameters; shared editor propagation unverified |
| 10 | Initial node | Smoke | pad/builder.js build, branch, seq | P T1 Basic sequential flow — builder.finish; see hierarchy.test.js for nested navigation |
| 11 | Flow final | Partial | pad/builder.js build, branch, seq | G branching — no outgoing final edges |
| 12 | Activity final | Partial | pad/builder.js build, branch, seq | G branching — activityFinal isolation |
| 13 | Continuation | Smoke | pad/builder.js build, branch, seq | P Sequence continuing into the enclosing process — builder.seq and finish |
| 14 | Strict sequence | Partial | pad/builder.js build, branch, seq | G bare and compound operands — three strict connectors, original PA retained |
| 15 | Weak sequence | Partial | pad/builder.js build, branch, seq | G weak operands — explicit dependencies, interaction operands only |
| 16 | Decision | UI | pad/builder.js build, branch, seq | B Branching — three guards; P Decision with an empty branch |
| 17 | Merge | Partial | pad/builder.js build, branch, seq | G branching — alternative paths; P T2 Alternative branches |
| 18 | Parallel branches | Smoke | pad/builder.js build, branch, seq | P T4 Parallel execution — builder.branch; terminated parallel case requires separate inspection |
| 19 | Explicit fork | Smoke | pad/builder.js build, branch, seq | P T5 Fork and join — branchKind fork |
| 20 | Explicit join | Smoke | pad/builder.js build, branch, seq | P T6 Conditional join — builder.seq |
| 21 | Join specification | UI | pad/builder.js build, branch, seq | B Branching — joinSpec edit and SVG |
| 22 | Combined join / fork | Partial | pad/builder.js build, branch, seq | G combined join and fork — combinedBars ID, 2 incoming and 2 outgoing |
| 23 | Loop control flow | Smoke | pad/builder.js build, branch, seq | P Loop with bounds and guard — guard and constraint; no single whole-loop dialog |
| 24 | Input pins | Partial | pad/builder.js addMetadataObjectFlows, pad/symbols.js | G signal time operation and call bindings; P Object node between pins |
| 25 | Output pins | UI | pad/builder.js addMetadataObjectFlows, pad/symbols.js | B Data and expansion — renamed output pin keeps ID |
| 26 | Typed pins and labels | Partial | pad/builder.js addMetadataObjectFlows, pad/symbols.js | G data and expansion — typed pins, cleanPin and setPins |
| 27 | Object node | Partial | pad/builder.js addMetadataObjectFlows, pad/symbols.js | G boundary parameters and typed state — object identity |
| 28 | Object state | Partial | pad/builder.js addMetadataObjectFlows, pad/symbols.js | G boundary parameters and typed state — changed state and SVG |
| 29 | Central Buffer Node | UI | pad/builder.js addMetadataObjectFlows, pad/symbols.js | G data and expansion — two incoming, one outgoing |
| 30 | Data Store Node | Smoke | pad/builder.js addMetadataObjectFlows, pad/symbols.js | P Data store and central buffer — inline conversion, no separate edit assertion |
| 31 | Activity Parameter Node | Partial | pad/builder.js addMetadataObjectFlows, pad/symbols.js | G boundary parameters and typed state — input and output on activity frame |
| 32 | Control flow | Partial | pad/builder.js addMetadataObjectFlows, pad/symbols.js | G direct creation — addEdge; R Activity workspace |
| 33 | Object flow | Partial | pad/builder.js addMetadataObjectFlows, pad/symbols.js | G data and expansion — pin IDs and shared path; P Several pins and object flows |
| 34 | Edge guard | UI | pad/renderer.js edgeLabels | B Branching — edited guard |
| 35 | Edge name | Partial | pad/renderer.js edgeLabels | G direct creation — name stored separately; P T10 exception label |
| 36 | Edge constraint | Smoke | pad/renderer.js edgeLabels | P Loop with bounds and guard — separate constraint |
| 37 | Notes and comments | Partial | uml-bridge.js bindStructures, toPadModel | G data and expansion — second-use note; G ambiguous note binding |
| 38 | Structured Activity Node | Partial | uml-bridge.js bindStructures, toPadModel | G structured loop and conditional model — structuredNodes; B Nested recovery |
| 39 | Structured Loop Node | Partial | uml-bridge.js bindStructures, toPadModel | G structured loop and conditional model — setup/test/body/variables, test position |
| 40 | Conditional Node | Partial | uml-bridge.js bindStructures, toPadModel | G structured loop and conditional model — clauses and results |
| 41 | Expansion Region | UI | uml-bridge.js bindStructures, toPadModel | B Data and expansion — parallel to stream |
| 42 | Expansion Nodes | Partial | uml-bridge.js bindStructures, toPadModel | G data and expansion — collection/element, boundary geometry |
| 43 | Ordinary lanes | UI | pad/builder.js group, uml-bridge.js fromPadModel | B Allocated partitions — lane order, rename |
| 44 | Named groups | UI | pad/builder.js group, uml-bridge.js fromPadModel | B Nested headers — parent rename and grouped SVG header |
| 45 | inlane | Partial | pad/builder.js group, uml-bridge.js fromPadModel | G retains explicit simultaneous ordinary memberships and rejects conflicting exclusions; G partitions covers two dimensions |
| 46 | notinlane | UI | pad/builder.js group, uml-bridge.js fromPadModel | B Structure rename — excluded Customer survives part rename |
| 47 | Object-derived lanes | Partial | pad/builder.js group, uml-bridge.js fromPadModel | G resolves object lanes — role ID and replacement display name |
| 48 | Multiple dimensions | Partial | pad/builder.js group, uml-bridge.js fromPadModel | G partitions — dimensions retained separately; manual reassignment across dimensions needs review |
| 49 | Nested partitions | UI | pad/builder.js group, uml-bridge.js fromPadModel | B Nested headers — sibling order and membership; G keeps two nested parent identities |
| 50 | «allocate» partition | UI | pad/builder.js group, uml-bridge.js fromPadModel | B Structure rename — R1 reassignment and live Station part rename, JSON and SVG |
| 51 | Interruptible region | UI | pad/builder.js events, catches, pad/renderer.js | I two exits; B Nested recovery — dashed frame and folding |
| 52 | Event-triggered interrupt | Partial | pad/builder.js events, catches, pad/renderer.js | G condition references — usage triggers; I two exits |
| 53 | Existing edge as interrupt | UI | pad/builder.js events, catches, pad/renderer.js | I e3 to e2 — geometry, SVG, round trip |
| 54 | Region-level indicator | UI | pad/builder.js events, catches, pad/renderer.js | B Nested recovery — data-region-interrupt on designated boundary |
| 55 | Noninterrupting accept | Partial | pad/builder.js events, catches, pad/renderer.js | G nested recovery — ordinary handler unmarked |
| 56 | Exception handler | Partial | pad/builder.js events, catches, pad/renderer.js | G nested recovery — typed Fault input and separate handler edge |
| 57 | Structural feature actions | Partial | uml-bridge.js padNode, toPadModel | G specialized read/write/add/remove/clear — feature, target, typed pin |
| 58 | Link actions | Partial | uml-bridge.js padNode, toPadModel | G specialized createLink/destroyLink/readLink/clearLink — ends and association |
| 59 | Other specialized actions | Partial | uml-bridge.js padNode, toPadModel | G specialized createObject/destroyObject/value/variable — explicit actionKind |
| 60 | Edge weight | UI | uml-bridge.js padNode, toPadModel | B Data and expansion — second producer weight=2 |
| 61 | Selection behavior | Partial | uml-bridge.js padNode, toPadModel | G data and expansion — pick |
| 62 | Transformation behavior | UI | uml-bridge.js padNode, toPadModel | B Data and expansion — convert; G data and expansion — source and result types |
| 63 | Decision input behavior | Partial | uml-bridge.js padNode, toPadModel | G decision input roles — computation annotation |
| 64 | Decision input flow | Partial | uml-bridge.js padNode, toPadModel | G decision input roles — edge flag; reconnect gesture unverified |
| 65 | Streaming parameters and pins | Partial | uml-bridge.js padNode, toPadModel | G specialized and data and expansion — independent pin streaming |
| 66 | Continuous rate | Partial | uml-bridge.js padNode, toPadModel | G specialized — continuous 1 Hz |
| 67 | Discrete rate | Partial | uml-bridge.js padNode, toPadModel | G data and expansion — discrete 3 Hz |
| 68 | Probability | Partial | uml-bridge.js padNode, toPadModel | G decision input roles — independent probability and guard |
