import cyclesFeedback from '../../fixtures/cycles-feedback.json';
import highCrossing from '../../fixtures/high-crossing.json';
import linearBranch from '../../fixtures/linear-branch.json';
import nestedRegions from '../../fixtures/nested-regions.json';
import type { ExternalGraphInput } from '../../src/types/graph';

// Fresh data per consumer so layout edits cannot change the import baseline.
export function benchmarkGraphs(): Array<[string, ExternalGraphInput]> {
  const fixtures: Array<[string, ExternalGraphInput]> = [
    ['linear-branch.json', linearBranch],
    ['cycles-feedback.json', cyclesFeedback],
    ['high-crossing.json', highCrossing],
    ['nested-regions.json', nestedRegions],
  ];
  return structuredClone(fixtures);
}
