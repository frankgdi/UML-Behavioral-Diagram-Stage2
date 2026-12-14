// Both grammars supply decimal tokens or '*'. Keep the original spelling in the AST.
export function orderedLoopBounds(min, max) {
  return min !== '*' && (max === '*' || BigInt(min) <= BigInt(max));
}
