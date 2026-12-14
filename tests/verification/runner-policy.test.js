import { describe, expect, it } from 'vitest';
import { browserSuites, verifyResults } from '../../scripts/verification-policy.mjs';

const passing = {
  success: true,
  numTotalTests: 1,
  numPassedTests: 1,
  numFailedTests: 0,
  numPendingTests: 0,
  testResults: [{ status: 'passed', assertionResults: [{ status: 'passed' }] }],
};

describe('verification runner guards', () => {
  it('accepts a complete passing report', () => {
    expect(verifyResults(passing).complete).toBe(true);
  });
  it.each([
    ['empty', { numTotalTests: 0, numPassedTests: 0, testResults: [] }],
    ['partially written', { numTotalTests: 2, numPassedTests: 2 }],
    ['skipped', { numPendingTests: 1 }],
    ['todo', { numTodoTests: 1 }],
    [
      'failed assertion despite green totals',
      { testResults: [{ status: 'passed', assertionResults: [{ status: 'failed' }] }] },
    ],
    ['collection error', { success: false }],
  ])('rejects %s reports', (_name, change) => {
    expect(verifyResults({ ...passing, ...change }).complete).toBe(false);
  });
  it('includes new browser suites without executing support code as a test', () => {
    const files = [
      'support',
      'stage2-regression',
      'o3-modification',
      'rs-conversion',
      'gh-native-roundtrip',
      'sequence-navigation',
      'another-group',
    ].map((name) => name + '.mjs');
    const names = browserSuites(files);
    expect(names).toContain('another-group');
    expect(names).not.toContain('support');
    expect(() => browserSuites(files.filter((file) => file !== 'sequence-navigation.mjs'))).toThrow(
      /sequence-navigation/,
    );
  });
});
