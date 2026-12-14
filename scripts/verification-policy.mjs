// A green process exit alone is not enough: an empty suite, a skipped test,
// or an incomplete JSON report cannot certify the behavioral contracts.
export function verifyResults(json) {
  const cases = json.testResults.flatMap((file) => file.assertionResults);
  const counts = {
    files: json.testResults.length,
    total: json.numTotalTests,
    passed: json.numPassedTests,
    failed: json.numFailedTests,
    skipped: json.numPendingTests + (json.numTodoTests ?? 0),
  };
  const complete =
    json.success === true &&
    counts.total > 0 &&
    counts.total === cases.length &&
    counts.passed === counts.total &&
    counts.failed === 0 &&
    counts.skipped === 0 &&
    json.testResults.every((file) => file.status === 'passed' && file.assertionResults.length > 0) &&
    cases.every((test) => test.status === 'passed');
  return { counts, complete };
}

export function browserSuites(files) {
  // Keep helper modules in support.mjs or a subdirectory. Every other
  // top-level .mjs in tests/browser is an executable acceptance suite.
  const names = files
    .filter((file) => file.endsWith('.mjs') && file !== 'support.mjs')
    .map((file) => file.slice(0, -4))
    .sort();
  const required = [
    'stage2-regression',
    'o3-modification',
    'rs-conversion',
    'gh-native-roundtrip',
    'sequence-navigation',
  ];
  const missing = required.filter((name) => !names.includes(name));
  if (missing.length) throw Error('Missing browser suites: ' + missing.join(', '));
  return names;
}
