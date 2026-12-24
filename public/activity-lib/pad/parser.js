/*
 * Classic-script API for PrettyAD. The workspace loader registers the shared
 * process-algebra parser before loading this script.
 */
(function (root) {
  'use strict';
  const AD = (root.PrettyAD = root.PrettyAD || {});

  class ParseError extends Error {
    constructor(message, source, position, location) {
      const before = source.slice(0, position);
      const line = location?.line ?? before.split('\n').length;
      const column = location?.column ?? position - before.lastIndexOf('\n');
      super(`${message} (line ${line}, column ${column})`);
      this.name = 'ParseError';
      this.position = position;
      this.line = line;
      this.column = column;
    }
  }

  function requireSyntax() {
    if (!AD.processAlgebraSyntax) {
      throw new Error(
        'PrettyAD.processAlgebraSyntax is not installed. Call installActivityParser(globalThis) from src/activity/processAlgebra.ts before using pad/parser.js directly in Node.',
      );
    }
    return AD.processAlgebraSyntax;
  }

  function parseProcessAlgebra(input, context, projection = false) {
    const source = String(input);
    const { ast, diagnostics } = requireSyntax().parse(source, projection);
    if (ast) return ast;
    const diagnostic = diagnostics[0];
    const location = diagnostic.span?.start;
    throw new ParseError(diagnostic.message, source, location?.offset ?? 0, location);
  }

  AD.ParseError = ParseError;
  AD.tokenize = source => requireSyntax().tokenize(String(source));
  AD.parseProcessAlgebra = parseProcessAlgebra;
})(typeof globalThis !== 'undefined' ? globalThis : this);
