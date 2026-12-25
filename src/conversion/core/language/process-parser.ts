import { ExpressionSyntax, recordedChainPrecedence } from './expression-syntax';
import { TOKEN_TYPES as T, type Token } from './token-types';
import type { SourceSpan } from '../shared/types';

export interface LocatedText { text: string; span: SourceSpan }
export interface ProcessAttribute extends LocatedText {
  values: LocatedText[];
  bodies: ProcessNode[];
  mode?: string;
  binding?: string;
}
export interface ProcessNode {
  kind: string;
  span: SourceSpan;
  operator: LocatedText;
  children: ProcessNode[];
  guards?: LocatedText[];
  operators?: LocatedText[];
  attributes?: ProcessAttribute[];
  reference?: LocatedText;
  details?: LocatedText[];
}
export interface ProcessDiagnostic {
  code: string;
  message: string;
  span: SourceSpan;
  text: string;
  path?: string[];
}
export interface ProcessParseResult {
  source: string;
  ast: ProcessNode | null;
  diagnostics: ProcessDiagnostic[];
}

const fragments = new Set(['neg','critical','opt','break','assert','ignore','consider','loop']);
const behaviors = new Set(['entry','exit','do']);
const pseudoTypes = new Set(['terminate','initial','shallowH','deepH','join','entryP','exitP','choice','junction','fork']);
const attrTypes = new Set(['activityFinal','interrupt','accept','catch','swimlanes','inlane','notinlane','expansion','defer','invariant']);
const operators = new Set(['seq','>>','.','strict','alt','par']);
const recordedPrecedence = [...recordedChainPrecedence, [T.dot, T.strict], [T.seq]];

function operatorFamily(token: Token): string | undefined {
  const text = token.lexeme;
  if (!operators.has(text)) return undefined;
  return text === '>>' || text === '.' ? 'strict' : text;
}
const span = (a: SourceSpan, b: SourceSpan): SourceSpan => ({ start: a.start, end: b.end });
const located = (t: Token): LocatedText => ({ text: t.lexeme, span: t.span });

class ParseFailure extends Error {}
class ProcessParser extends ExpressionSyntax {
  private depth = 0;
  readonly diagnostics: ProcessDiagnostic[];
  constructor(source: string, private readonly recorded = false) {
    super(source, 'activity');
    this.diagnostics = this.lexicalDiagnostics.map(d => ({
      code: d.code, message: d.message, span: d.span!,
      text: source.slice(d.span!.start.offset, d.span!.end.offset)
    }));
  }
  private take() { return this.advance(); }
  private is(s: string) { return this.peek().lexeme === s; }
  private eat(s: string) { if (!this.is(s)) return false; this.take(); return true; }
  private fail(message: string, t = this.peek(), code = 'PROCESS_SYNTAX'): never {
    this.diagnostics.push({ code, message, span: t.span, text: t.lexeme });
    throw new ParseFailure();
  }
  private expect(s: string) { if (!this.is(s)) this.fail('Expected ' + JSON.stringify(s) + '.'); return this.take(); }
  private name() {
    const t = this.peek();
    if (t.type !== 'identifier') this.fail('Expected a name.');
    return located(this.take());
  }
  private quoted() {
    const t = this.peek();
    if (t.type !== 'stringLiteral') this.fail('Expected a double-quoted name.');
    try { if (!JSON.parse(t.lexeme).trim()) this.fail('A name cannot be empty.', t); }
    catch (e) { if (e instanceof ParseFailure) throw e; this.fail('Invalid quoted name.', t); }
    return located(this.take());
  }
  private node(kind: string, op: LocatedText, children: ProcessNode[], end: SourceSpan): ProcessNode {
    return { kind, operator: op, children, span: span(op.span, end) };
  }
  private condition(): LocatedText {
    const start = this.peek();
    const tokens = this.readConditionTokens(
      token => token.lexeme === ',' || token.lexeme === ']',
      token => this.fail('Unexpected delimiter in condition.', token),
    );
    const last = tokens?.at(-1);
    if (!last) this.fail('Expected a complete condition.');
    return { text: this.source.slice(start.span.start.offset, last.span.end.offset), span: span(start.span, last.span) };
  }
  private expression(): ProcessNode {
    if (++this.depth > 200) this.fail('Expression is nested too deeply.');
    const result = this.operatorChain(0);
    this.depth--;
    return result;
  }

  private operatorChain(level: number): ProcessNode {
    const precedence = this.recorded ? recordedPrecedence[level] : undefined;
    if (this.recorded && !precedence) return this.primary();
    const guards: LocatedText[] = [];
    const chain = this.readChain<ProcessNode>({
      family: token => !precedence || precedence.includes(token.type) ? operatorFamily(token) : undefined,
      operand: operator => {
        if (operator && [')',']',',',':',''].includes(this.peek().lexeme)) {
          this.fail('Expected an operand after ' + operator.lexeme + '.');
        }
        return this.recorded ? this.operatorChain(level + 1) : this.primary();
      },
      beforeOperand: (operator, { operators: previousOperators }) => {
        if (operator.lexeme !== 'alt') return true;
        const first = previousOperators.length === 0;
        if (this.eat('[')) {
          guards.push(this.condition());
          if (first) {
            this.expect(',');
            guards.push(this.condition());
          }
          this.expect(']');
        } else {
          guards.push({ text: '', span: operator.span });
          if (first) guards.push({ text: '', span: operator.span });
        }
        return true;
      },
      mixed: (next, { operands }) => {
        const first = operands[0];
        const last = operands[operands.length - 1];
        const prefix = this.source.slice(first.span.start.offset, last.span.end.offset);
        const before = this.source.slice(first.span.start.offset, last.span.start.offset).trimEnd();
        const operand = this.source.slice(last.span.start.offset, last.span.end.offset);
        this.fail(`Mixed chain operators require parentheses. Write (${prefix}) ${next.lexeme} … or ${before} (${operand} ${next.lexeme} …).`, next, 'PROCESS_MIXED_CHAIN_OPERATORS');
      },
    });
    if (!chain) return this.fail('Expected a process expression.');
    const { family, operands, operators: chainOperators } = chain;
    if (family === undefined) return operands[0];
    return {
      kind: family, operator: located(chainOperators[0]), operators: chainOperators.map(located),
      children: operands, span: span(operands[0].span, operands[operands.length - 1].span),
      ...(family === 'alt' && { guards }),
    };
  }
  private primary(): ProcessNode {
    const t = this.take(), op = located(t), s = t.lexeme;
    if (!s || [')',']',',',':'].includes(s) || operators.has(s)) this.fail('Expected a process expression.', t);
    if (['0','◉','C','©'].includes(s)) return this.node('marker', op, [], t.span);
    if (s === 'ref') {
      const reference = this.name();
      return { ...this.node('ref', op, [], reference.span), reference };
    }
    if (s === 'raise') {
      this.expect('['); const name = this.quoted(); const end = this.expect(']');
      return { ...this.node('raise', op, [], end.span), details: [name] };
    }
    if (s === 'fork') {
      this.expect('('); const children = [this.expression()]; this.expect(',');
      do { children.push(this.expression()); } while (this.eat(','));
      return this.node('fork', op, children, this.expect(')').span);
    }
    if (s === 'join') {
      const details: LocatedText[] = [];
      if (this.eat('[')) { details.push(this.condition()); this.expect(']'); }
      return { ...this.node('join', op, [], this.previous().span), details };
    }
    if (s === 'pseudo') {
      this.expect('('); const type = this.take();
      if (!pseudoTypes.has(type.lexeme)) this.fail('Unknown pseudostate type.', type);
      const children: ProcessNode[] = [];
      if (this.eat(':')) {
        children.push(this.expression());
        while (this.eat(',')) children.push(this.expression());
      }
      if (['choice','junction'].includes(type.lexeme) && !children.length ||
          type.lexeme === 'fork' && children.length < 2 ||
          type.lexeme === 'terminate' && children.length ||
          !['choice','junction','fork'].includes(type.lexeme) && children.length > 1) this.fail('Invalid pseudostate branches.', type);
      return { ...this.node('pseudo', op, children, this.expect(')').span), details: [located(type)] };
    }
    if (behaviors.has(s)) {
      this.expect('('); const first = this.expression(); this.expect(':'); const body = this.expression();
      return this.node(s, op, [first, body], this.expect(')').span);
    }
    const nextLex = this.peek(1).lexeme;
    if (s === '(' && ((this.is('guard') && nextLex === '[') || (this.is('-') && nextLex === ','))) {
      const start = this.peek();
      // Legacy augmented interactions use three comma-separated fields.
      const details: LocatedText[] = [];
      if (this.eat('guard')) {
        this.expect('['); details.push(this.condition()); this.expect(']');
      } else this.expect('-');
      this.expect(',');
      if (!this.eat('-')) {
        do {
          const field = this.take();
          if (!['pre','post'].includes(field.lexeme)) this.fail('Expected pre or post.', field);
          this.expect('['); details.push(this.quoted()); this.expect(']');
        } while (this.is('pre') || this.is('post'));
      }
      this.expect(',');
      const field = this.take();
      if (!['name','behavior'].includes(field.lexeme)) this.fail('Expected name or behavior.', field);
      this.expect('[');
      const identity = this.take();
      if (!['identifier','stringLiteral'].includes(identity.type)) this.fail('Expected an interaction name.', identity);
      details.push(located(identity));
      if (field.lexeme === 'name' && this.eat(',')) {
        this.expect('smd'); this.expect(':');
        const smdTarget = this.peek();
        if (!['identifier','stringLiteral'].includes(smdTarget.type)) this.fail('Expected an SMD target name.', smdTarget);
        details.push(located(this.take()));
      }
      this.expect(']');
      let behaviorRef: LocatedText | undefined;
      if (field.lexeme === 'name' && this.eat(',')) {
        this.expect('behavior'); this.expect('[');
        if (this.eat('ref')) {
          behaviorRef = this.name();
          details.push(behaviorRef);
        } else details.push(this.name());
        this.expect(']');
      }
      const end = this.expect(')');
      const children = behaviorRef ? [{ ...this.node('ref', behaviorRef, [], behaviorRef.span), reference: behaviorRef }] : [];
      return { ...this.node('interaction', located(identity), children, end.span), span: span(t.span, end.span), details: [located(start), ...details] };
    }
    if (s === '(') {
      if (this.eat('[')) {
        const attributes: ProcessAttribute[] = [];
        if (!this.is(']')) do { attributes.push(this.attribute()); } while (this.eat(','));
        this.expect(']'); this.expect(':'); const body = this.expression();
        return { ...this.node('region', op, [body], this.expect(')').span), attributes };
      }
      if (fragments.has(this.peek().lexeme)) {
        const f = this.take(); const details: LocatedText[] = [];
        if (f.lexeme === 'loop' && this.eat('(')) {
          const start = this.peek();
          const min = this.take();
          if (!/^\d+$/.test(min.lexeme)) this.fail('Expected a non-negative loop bound.', start);
          details.push(located(min));
          if (this.eat(',')) {
            const max = this.take();
            if (!/^(\d+|\*)$/.test(max.lexeme) || max.lexeme !== '*' && Number(max.lexeme) < Number(min.lexeme)) this.fail('Invalid loop bounds.', max);
            details.push(located(max));
          }
          this.expect(')');
        }
        if (['opt','break','assert'].includes(f.lexeme) || f.lexeme === 'loop' && this.is('[')) {
          this.expect('['); details.push(this.condition()); this.expect(']');
        }
        if (['ignore','consider'].includes(f.lexeme)) {
          this.expect('['); details.push(this.name());
          while (this.eat(',')) details.push(this.name());
          this.expect(']');
        }
        this.expect(':'); const body = this.expression();
        const end = this.expect(')').span;
        return { ...this.node(f.lexeme, located(f), [body], end), span: span(t.span, end), details };
      }
      const body = this.expression(); const end = this.expect(')');
      return this.node('group', op, [body], end.span);
    }
    if (t.type === 'identifier') return this.node('interaction', op, [], t.span);
    return this.fail('Expected an interaction or process expression.', t);
  }
  private attribute(): ProcessAttribute {
    const t = this.take(); const a: ProcessAttribute = { ...located(t), values: [], bodies: [] };
    if (t.type === 'stringLiteral') return a;
    if (!attrTypes.has(t.lexeme)) this.fail('Unknown region attribute.', t);
    if (t.lexeme === 'activityFinal') return a;
    this.expect('[');
    if (t.lexeme === 'invariant') a.values.push(this.condition());
    else if (t.lexeme === 'expansion') {
      const mode = this.take();
      if (!['iterative','parallel','stream'].includes(mode.lexeme)) this.fail('Expected iterative, parallel or stream.', mode);
      a.mode = mode.lexeme;
      a.values.push(located(mode));
      if (this.eat(',')) { const binding = this.quoted(); a.values.push(binding); a.binding = binding.text; }
    } else if (['interrupt','accept','catch'].includes(t.lexeme)) {
      do {
        a.values.push(t.lexeme === 'catch' ? this.quoted() : this.name());
        this.expect(':'); a.bodies.push(this.expression());
      } while (this.eat(','));
    } else if (t.lexeme === 'defer') {
      a.values.push(this.name()); while (this.eat(',')) a.values.push(this.name());
    } else {
      if (this.is('object') && t.lexeme === 'swimlanes') a.values.push(located(this.take()));
      else {
        a.values.push(this.quoted());
        if (this.eat(':')) {
          a.values.push(this.is('object') && t.lexeme === 'swimlanes' ? located(this.take()) : this.quoted());
        }
        while (this.eat(',')) a.values.push(this.quoted());
      }
    }
    const end = this.expect(']'); a.span = span(t.span, end.span);
    return a;
  }
  parse(): ProcessParseResult {
    let ast: ProcessNode | null = null;
    if (!this.diagnostics.length) {
      try {
        ast = this.expression();
        if (this.peek().type !== 'eof') this.fail('Unexpected text after the expression.');
      } catch (e) { if (!(e instanceof ParseFailure)) throw e; ast = null; }
    }
    return { source: this.source, ast, diagnostics: this.diagnostics };
  }
}
export function parseProcess(source: string, allowRecordedPrecedence = false): ProcessParseResult {
  const revised = new ProcessParser(source).parse();
  if (allowRecordedPrecedence && revised.diagnostics[0]?.code === 'PROCESS_MIXED_CHAIN_OPERATORS') {
    return new ProcessParser(source, true).parse();
  }
  return revised;
}
