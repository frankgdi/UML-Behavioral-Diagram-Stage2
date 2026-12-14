## Summary
- Integrate hierarchy navigation natively into the existing J&K Sequence workspace (no iframe or duplicate renderer).
- Add frame modes, recursive compact rendering, focus-scoped depth and zoom shortcuts, persistent viewport, child interaction windows and external context.
- Preserve canonical `parentId`, existing layout geometry, Pretty import and shared Smart Open/Save JSON. Add optional reference-definition metadata for supported named R&S conversions.
- Add preset 8, importable examples, regression tests and manual/browser acceptance guide.

## Verification
- 16 focused navigation tests passed under Node's native test runner; all seven original preset geometries match the target baseline; eighth preset renders.
- Actual Sequence editor DOM harness and focused TypeScript checks passed.
- Full `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, and native browser regression/acceptance are pending local verification because npm dependencies could not be installed in the assistant's environment. Update this section with actual local results before submitting.

## Scope and limitations
No layout redesign, hierarchy creation, parser changes, other-workspace changes, additional runtime dependencies or whole-studio direct-file conversion. Unsupported references remain placeholders; child windows are independent navigation views. See `docs/sequence-navigation/INTEGRATION_GUIDE.md`.
