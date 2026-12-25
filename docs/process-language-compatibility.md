# Process algebra parser and diagram checks

The Process Algebra panel is available in the four behavioral workspaces. Load a recorded expression or enter one, choose a target, and select Check. Switching targets preserves the expression. Select a diagnostic to select its source text. Referenced definitions are shown separately with their own locations. Generate preview uses the existing SD, SMD and AD builders after a successful check. A builder can still reject a construct it cannot render. The IOD workspace currently provides a native graph editor and no process-expression renderer.

## Service interface

```ts
import { checkProcess } from '../src/conversion/processCompatibility';

const result = checkProcess('ref ChargeCard alt ref RejectPayment', 'IOD', {
  definitions: {
    ChargeCard: { kind: 'interaction', source: 'i1' },
    RejectPayment: { kind: 'AD', source: 'i2' }
  }
});
// validSyntax is true. compatible is false.
// diagnostics identifies RejectPayment and the required reference type.
```

Use `checkProcessDocument` for saved expressions containing named equations. The entry point follows the semantic analyzer: the first equation that no other equation references through `ref X` or `behavior[ref X]`, or the first equation when every equation is referenced. The other equations are available as definitions. Equations not reachable from the entry equation are also checked. Their problems are reported with `severity: 'warning'` and the `equation` name, and they do not change `compatible`, so an unused support definition does not make the document incompatible. Supply explicit definition kinds for IOD when the model has them. The document adapter currently assigns the requested diagram kind to equations without model type information, and assigns SD for IOD. Prefer `checkProcess` with explicit definitions when that assumption is unsuitable.

The result contains the original source, an AST, separate syntax and compatibility flags, and diagnostics. A diagnostic contains the offending text, a half-open span with zero-based UTF-16 offsets and one-based line and column numbers, and the source containing that span. An empty span marks an insertion point. Reference diagnostics can contain a path and model element origin. Pass `sourceMap` ranges to associate generated text with model IDs. Pass `interactions` when a complete interaction catalog is available to check interaction names. Without a catalog, names are syntactically accepted.

IOD integration can pass `inlineInteractions` with the start and end offsets of complete inline expression nodes from the shared model. These nodes are checked with SD rules. Outer control flow remains under IOD rules. No additional delimiters are required. IOD references must resolve to an interaction or SD. The current native IOD drawing model represents interaction uses by label and has no inline SD field. The IOD group can supply the boundaries and typed definitions through the checker interface. The JSON context in the panel accepts the same options.

## Construct rules

The exported `compatibilityRules` table is the executable source of the following rules. A listed target accepts the construct in its own context. Children are checked independently. Acceptance describes the shared checker and does not guarantee that a particular renderer implements the construct.

| Construct | Direct targets | Context |
| --- | --- | --- |
| Interaction, markers, grouping, strict sequence, alternative | SD, SMD, AD, IOD | IOD references require typed definitions |
| Weak sequence `seq` | SD | Preserve weak ordering |
| Parallel | SD, SMD, AD, IOD | IOD outer control flow or inline SD according to model boundaries |
| Fork, join | SMD, AD, IOD | Target renderer may require paired fork and join |
| Entry, exit, do, pseudostate | SMD | Children are checked independently |
| Combined fragments except loop | SD | Also accepted inside an IOD inline SD |
| Loop | SD, AD | Renderer support can be narrower |
| Raise, activityFinal, interrupt, accept, catch, swimlanes, inlane, notinlane, expansion | AD | Expansion mode is iterative, parallel or stream |
| Defer, invariant | SMD | Attribute values retain their locations |
| Quoted region name | SD, SMD, AD, IOD | Grouping context determines rendering |

The exported `conversionAvailability` records alternative targets suggested for state constructs. Actual cross-diagram conversion remains subject to the existing converter rules, including constraints on nested references and object flows.

## Grammar decisions

The equation parser, PrettyAD, Pretty Sequence and the revised checker share token handling, operator-chain parsing and condition delimiters in `src/conversion/core/language/`. Each grammar supplies its operator rules, syntax extensions and AST adapter.

New expressions use one operator family per chain. The spellings `>>`, `.` and `strict` belong to the same family. Thus `a >> b . c` is legal, while `a seq b strict c` requires parentheses. When the panel loads a diagram's recorded source, Check and Generate preview can use the earlier equation precedence for a mixed chain. Editing that source returns to the grouping requirement. The checker reports positions in the original text in both cases.

The first guarded alternative supplies two guards, and each following alternative supplies one. Missing guards and the explicit dash are retained. For example, `a alt b alt[g3] c` retains two missing guards and the third guard. A single first guard is rejected because its operand is ambiguous.

The state behavior form is interpreted as `entry(behavior : body)`, with a full expression on either side. The grammar's optional pseudostate body is permitted for initial, history and connection pseudostates. Choice and junction require at least one branch and fork requires at least two. A terminate pseudostate has no branches.

## Verification

Run `npm test -- processCompatibility` for the focused tests and `python scripts/run_checks.py` for the project checks. The focused tests cover the assignment examples, syntax locations, a correction, target changes, two independent unsupported constructs, references, recursion, inline boundaries and source preservation. Manual rendering and inline SD authoring in the native IOD editor remain unverified.

