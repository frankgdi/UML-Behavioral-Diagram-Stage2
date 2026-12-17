# GHIP Activity Diagram — working inventory

Based on classroom main 991f529. This is a partial implementation, not a sign-off on all 68 requirements.

## Two exits, one interrupt

1. In Activity Diagram choose **Two exits, one interrupt**. Both Check actions use i1. The selected exit e3 leaves n2 (second use); e2 is plain.
2. Select the dashed frame, then change **中斷出口** to e2. No extra edge is created. Save JSON. Switch to another example and reopen the file with Smart Open.
3. Choose **程序代數… → 目前活動圖（含中斷出口設定） → 建立**. This projects from PA and context, not saved geometry. Verify e2 remains marked. Switch back to e3 and repeat.
4. Compare the exported SVG and model. The selected edge alone must carry the zigzag. Move the protected nodes and reroute the exits to check placement.

The sample is in public/activity-lib/pad/examples.js. The local context extension interruptExits records regionId, triggerId, edgeId, from and to. An assignment changes the interrupt designation, not the handler graph. IDs are stable for unchanged PA, not arbitrary source rewrites. This is not a general IUT/condition-library resolver. Only generated triggers and eligible existing control exits are offered. Other semantic edits can still invalidate the source. Region-wide triggers, arbitrary direct creation and multi-trigger swaps are not certified.

## Reproduction

- npm test and npm run build. The focused suite is tests/activity/interruptExit.test.js. It covers both layouts, model round trips, SVG paths, invalid bindings, nested boundary geometry and rerouting. The 31-example smoke check is not a per-feature acceptance test.
- With playwright-core and Chromium installed, run CHROME_PATH=/path/to/chrome node tests/browser/ghip-interrupt.mjs after building. The Chromium test covers the UI selector, JSON download, Smart Open and fresh projection. Dragging both exits is covered by model geometry changes, not browser gestures.

## Assignment inventory

Baseline columns are the assignment's ratings, not new test results. Pending means not individually verified here. Partial means related evidence exists, not that all requirements pass.

| Feature | Native | Shared | Draw | Edit | Current evidence |
|---|---|---|---|---|---|
| Ordinary action | Yes | Yes | Yes | Yes | Pending |
| Call Behavior Action | Yes | Yes | Yes | Yes | Pending |
| Process reference | Part | Yes | Yes | Part | Pending |
| Send Signal Action | Yes | None | Yes | Yes | Pending |
| Accept Event Action | Yes | None | Yes | Yes | Pending |
| Accept Time Event Action | Yes | None | Yes | Yes | Pending |
| Raise Exception Action | Yes | None | Yes | Part | Pending |
| Operation call | Part | Part | Part | Part | Pending |
| Action labels and parameters | Part | Part | Yes | Part | Pending |
| Initial node | Yes | Yes | Yes | Yes | Pending |
| Flow final | Yes | Yes | Yes | Yes | Pending |
| Activity final | Yes | None | Yes | Yes | Pending |
| Continuation | Yes | Yes | Yes | Yes | Pending |
| Strict sequence | Part | Yes | Yes | Yes | Pending |
| Weak sequence | None | None | Part | None | Pending |
| Decision | Yes | Yes | Yes | Yes | Pending |
| Merge | Yes | Yes | Yes | Yes | Pending |
| Parallel branches | Yes | Yes | Yes | Yes | Pending |
| Explicit fork | Part | Part | Yes | Yes | Pending |
| Explicit join | Part | Part | Yes | Yes | Pending |
| Join specification | Yes | None | Yes | Yes | Pending |
| Combined join / fork | Part | Part | Part | Part | Pending |
| Loop control flow | Yes | None | Yes | Part | Pending |
| Input pins | Yes | None | Yes | Yes | Pending |
| Output pins | Yes | None | Yes | Yes | Pending |
| Typed pins and labels | Yes | None | Yes | Yes | Pending |
| Object node | Yes | None | Yes | Yes | Pending |
| Object state | Yes | None | Yes | Yes | Pending |
| Central Buffer Node | Yes | None | Yes | Yes | Pending |
| Data Store Node | Yes | None | Yes | Yes | Pending |
| Activity Parameter Node | None | None | None | None | Pending |
| Control flow | Yes | Yes | Yes | Yes | Pending |
| Object flow | Yes | None | Yes | Yes | Pending |
| Edge guard | Part | Part | Yes | Yes | Pending |
| Edge name | Part | None | Yes | Yes | Pending |
| Edge constraint | Part | None | Yes | Yes | Pending |
| Notes and comments | Yes | Part | Yes | Yes | Pending |
| Structured Activity Node | Part | Yes | Yes | Yes | Pending |
| Structured Loop Node | Part | None | Part | Part | Pending |
| Conditional Node | Part | Part | Part | Part | Pending |
| Expansion Region | None | None | None | None | Pending |
| Expansion Nodes | None | None | None | None | Pending |
| Ordinary lanes | Yes | None | Yes | Yes | Pending |
| Named groups | Part | None | Part | Part | Pending |
| inlane | Part | None | Yes | Part | Pending |
| notinlane | Part | None | Part | None | Pending |
| Object-derived lanes | Yes | None | Yes | Part | Pending |
| Multiple dimensions | Part | None | Part | Part | Pending |
| Nested partitions | Part | None | Part | Part | Pending |
| «allocate» partition | None | None | None | None | Pending |
| Interruptible region | Yes | None | Yes | Yes | Partial: interruptExit.test.js + ghip-interrupt.mjs |
| Event-triggered interrupt | Yes | None | Yes | Part | Partial: interruptExit.test.js + ghip-interrupt.mjs |
| Existing edge as interrupt | Part | None | Yes | Part | Partial: interruptExit.test.js + ghip-interrupt.mjs |
| Region-level indicator | None | None | None | None | Pending |
| Noninterrupting accept | Yes | None | Yes | Part | Pending |
| Exception handler | Part | None | Yes | Part | Pending |
| Structural feature actions | None | None | Part | Part | Pending |
| Link actions | None | None | Part | Part | Pending |
| Other specialized actions | Part | None | Part | Part | Pending |
| Edge weight | None | None | Part | Part | Pending |
| Selection behavior | None | None | None | None | Pending |
| Transformation behavior | None | None | None | None | Pending |
| Decision input behavior | None | None | None | None | Pending |
| Decision input flow | None | None | None | None | Pending |
| Streaming parameters and pins | None | None | None | None | Pending |
| Continuous rate | None | None | None | None | Pending |
| Discrete rate | None | None | None | None | Pending |
| Probability | None | None | None | None | Pending |
