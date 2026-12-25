/**
 * Safe, zero-eval recursive-descent Formula Engine for Worksheet Derived Columns.
 * Supports:
 * - Column references: [TT-101], [Feed Flow]
 * - Arithmetic: +, -, *, /, ^, unary -
 * - Comparisons: <, <=, >, >=, ==, !=
 * - Functions: abs, sqrt, ln, log, log10, exp, sin, cos, round, min, max, if(cond, a, b)
 * - Series functions: lag(col, k), diff(col), rolling_mean(col, w), zscore(col)
 */
import { ValidationError } from './errors.ts';
import type { CellValue, TabularDataset } from './types.ts';

type TokenType =
  | 'num'
  | 'ident'
  | 'col'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'eof';

interface Token {
  type: TokenType;
  value: string;
}

const FORBIDDEN_IDENTIFIERS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'process',
  'global',
  'globalThis',
  'eval',
  'Function',
  'require',
  'import',
]);

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = expr.length;
  while (i < n) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '[') {
      const end = expr.indexOf(']', i + 1);
      if (end < 0) throw new ValidationError('Unclosed column reference "[" in formula.');
      const colName = expr.slice(i + 1, end).trim();
      if (!colName) throw new ValidationError('Empty column reference "[]" in formula.');
      tokens.push({ type: 'col', value: colName });
      i = end + 1;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < n && expr[i + 1] >= '0' && expr[i + 1] <= '9')) {
      let j = i;
      while (j < n && /[0-9.]/.test(expr[j])) j++;
      if (j < n && (expr[j] === 'e' || expr[j] === 'E')) {
        j++;
        if (j < n && (expr[j] === '+' || expr[j] === '-')) j++;
        while (j < n && /[0-9]/.test(expr[j])) j++;
      }
      const raw = expr.slice(i, j);
      if (!Number.isFinite(Number(raw))) {
        throw new ValidationError(`Invalid numeric literal '${raw}' in formula.`);
      }
      tokens.push({ type: 'num', value: raw });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < n && /[a-zA-Z0-9_]/.test(expr[j])) j++;
      const ident = expr.slice(i, j);
      if (FORBIDDEN_IDENTIFIERS.has(ident)) {
        throw new ValidationError(`Forbidden identifier '${ident}' in formula.`);
      }
      const lower = ident.toLowerCase();
      if (lower === 'and' || lower === 'or' || lower === 'not') {
        tokens.push({ type: 'op', value: lower });
      } else {
        tokens.push({ type: 'ident', value: ident });
      }
      i = j;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ')' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ',' });
      i++;
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '==' || two === '!=') {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if (two === '&&') {
      tokens.push({ type: 'op', value: 'and' });
      i += 2;
      continue;
    }
    if (two === '||') {
      tokens.push({ type: 'op', value: 'or' });
      i += 2;
      continue;
    }
    if (ch === '!') {
      tokens.push({ type: 'op', value: 'not' });
      i++;
      continue;
    }
    if ('+-*/^<>'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new ValidationError(`Unexpected character '${ch}' in formula.`);
  }
  tokens.push({ type: 'eof', value: '' });
  return tokens;
}

type AstNode =
  | { kind: 'num'; value: number }
  | { kind: 'col'; name: string }
  | { kind: 'unary'; op: '-' | 'not'; arg: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'call'; name: string; args: AstNode[] };

class FormulaParser {
  private pos = 0;
  private depth = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.pos] ?? { type: 'eof', value: '' };
  }
  private consume(): Token {
    const t = this.peek();
    this.pos++;
    return t;
  }

  parse(): AstNode {
    const node = this.parseOr();
    if (this.peek().type !== 'eof') {
      throw new ValidationError(`Unexpected token '${this.peek().value}' in formula.`);
    }
    return node;
  }

  private parseOr(): AstNode {
    let left = this.parseAnd();
    while (this.peek().type === 'op' && this.peek().value === 'or') {
      this.consume();
      const right = this.parseAnd();
      left = { kind: 'binary', op: 'or', left, right };
    }
    return left;
  }

  private parseAnd(): AstNode {
    let left = this.parseNot();
    while (this.peek().type === 'op' && this.peek().value === 'and') {
      this.consume();
      const right = this.parseNot();
      left = { kind: 'binary', op: 'and', left, right };
    }
    return left;
  }

  private parseNot(): AstNode {
    if (this.peek().type === 'op' && this.peek().value === 'not') {
      this.consume();
      return { kind: 'unary', op: 'not', arg: this.parseNot() };
    }
    return this.parseComparison();
  }

  private parseComparison(): AstNode {
    let left = this.parseAddSub();
    while (
      this.peek().type === 'op' &&
      ['<', '<=', '>', '>=', '==', '!='].includes(this.peek().value)
    ) {
      const op = this.consume().value;
      const right = this.parseAddSub();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAddSub(): AstNode {
    let left = this.parseMulDiv();
    while (this.peek().type === 'op' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMulDiv();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseMulDiv(): AstNode {
    let left = this.parseUnary();
    while (this.peek().type === 'op' && (this.peek().value === '*' || this.peek().value === '/')) {
      const op = this.consume().value;
      const right = this.parseUnary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): AstNode {
    if (this.peek().type === 'op' && this.peek().value === '-') {
      this.consume();
      return { kind: 'unary', op: '-', arg: this.parseUnary() };
    }
    if (this.peek().type === 'op' && this.peek().value === '+') {
      this.consume();
      return this.parseUnary();
    }
    return this.parsePower();
  }

  private parsePower(): AstNode {
    let base = this.parsePrimary();
    if (this.peek().type === 'op' && this.peek().value === '^') {
      this.consume();
      const exp = this.parseUnary();
      base = { kind: 'binary', op: '^', left: base, right: exp };
    }
    return base;
  }

  private parsePrimary(): AstNode {
    this.depth++;
    if (this.depth > 64) {
      throw new ValidationError('Formula nesting depth exceeds safe limit.');
    }
    try {
      const tok = this.peek();
      if (tok.type === 'num') {
        this.consume();
        return { kind: 'num', value: Number(tok.value) };
      }
      if (tok.type === 'col') {
        this.consume();
        return { kind: 'col', name: tok.value };
      }
      if (tok.type === 'ident') {
        this.consume();
        if (this.peek().type === 'lparen') {
          this.consume();
          const args: AstNode[] = [];
          if (this.peek().type !== 'rparen') {
            args.push(this.parseOr());
            while (this.peek().type === 'comma') {
              this.consume();
              args.push(this.parseOr());
            }
          }
          if (this.peek().type !== 'rparen') {
            throw new ValidationError(`Missing ')' in call to ${tok.value}().`);
          }
          this.consume();
          return { kind: 'call', name: tok.value.toLowerCase(), args };
        }
        // Bare identifier treated as column reference if not followed by '('
        return { kind: 'col', name: tok.value };
      }
      if (tok.type === 'lparen') {
        this.consume();
        const inner = this.parseOr();
        if (this.peek().type !== 'rparen') {
          throw new ValidationError("Missing closing ')' in formula.");
        }
        this.consume();
        return inner;
      }
      throw new ValidationError(`Unexpected token '${tok.value || 'EOF'}' in formula.`);
    } finally {
      this.depth--;
    }
  }
}

function getNumericColumn(table: TabularDataset, colName: string): number[] {
  if (!table.columns.includes(colName)) {
    throw new ValidationError(`Referenced column '${colName}' not found in dataset.`);
  }
  return table.rows.map((r) => {
    const v = r[colName];
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      return Number.isFinite(n) ? n : NaN;
    }
    return NaN;
  });
}

function evalVector(node: AstNode, table: TabularDataset, cache: Map<string, number[]>): number[] {
  const n = table.rows.length;
  switch (node.kind) {
    case 'num':
      return new Array<number>(n).fill(node.value);
    case 'col': {
      let arr = cache.get(node.name);
      if (!arr) {
        arr = getNumericColumn(table, node.name);
        cache.set(node.name, arr);
      }
      return arr;
    }
    case 'unary': {
      const a = evalVector(node.arg, table, cache);
      if (node.op === 'not') {
        return a.map((v) => (Number.isFinite(v) ? (v === 0 ? 1 : 0) : NaN));
      }
      return a.map((v) => -v);
    }
    case 'binary': {
      const l = evalVector(node.left, table, cache);
      const r = evalVector(node.right, table, cache);
      const out = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        const a = l[i];
        const b = r[i];
        if (!Number.isFinite(a) || !Number.isFinite(b)) {
          out[i] = NaN;
          continue;
        }
        switch (node.op) {
          case '+': out[i] = a + b; break;
          case '-': out[i] = a - b; break;
          case '*': out[i] = a * b; break;
          case '/': out[i] = b === 0 ? NaN : a / b; break;
          case '^': out[i] = Math.pow(a, b); break;
          case '<': out[i] = a < b ? 1 : 0; break;
          case '<=': out[i] = a <= b ? 1 : 0; break;
          case '>': out[i] = a > b ? 1 : 0; break;
          case '>=': out[i] = a >= b ? 1 : 0; break;
          case '==': out[i] = a === b ? 1 : 0; break;
          case '!=': out[i] = a !== b ? 1 : 0; break;
          case 'and': out[i] = a !== 0 && b !== 0 ? 1 : 0; break;
          case 'or': out[i] = a !== 0 || b !== 0 ? 1 : 0; break;
          default: out[i] = NaN;
        }
      }
      return out;
    }
    case 'call': {
      const fn = node.name;
      const args = node.args;
      if (fn === 'lag') {
        if (args.length < 1 || args.length > 2) {
          throw new ValidationError('lag(expr, k) requires 1 or 2 arguments.');
        }
        const series = evalVector(args[0], table, cache);
        const k = args[1] ? Math.max(0, Math.min(n, Math.round(evalVector(args[1], table, cache)[0] ?? 1))) : 1;
        return series.map((_, i) => (i - k >= 0 ? series[i - k] : NaN));
      }
      if (fn === 'diff') {
        if (args.length < 1 || args.length > 2) {
          throw new ValidationError('diff(expr, k?) requires 1 or 2 arguments.');
        }
        const series = evalVector(args[0], table, cache);
        const k = args[1] ? Math.max(1, Math.min(n, Math.round(evalVector(args[1], table, cache)[0] ?? 1))) : 1;
        return series.map((v, i) => (i - k >= 0 ? v - series[i - k] : NaN));
      }
      if (fn === 'rolling_mean') {
        if (args.length !== 2) {
          throw new ValidationError('rolling_mean(expr, window) requires 2 arguments.');
        }
        const series = evalVector(args[0], table, cache);
        const w = Math.max(1, Math.min(5000, Math.round(evalVector(args[1], table, cache)[0] ?? 5)));
        const out = new Array<number>(n);
        // Exact O(n) sliding window using prefix sums (no O(n*w) DoS and zero cancellation drift on NaNs)
        const prefixSum = new Float64Array(n + 1);
        const prefixCnt = new Int32Array(n + 1);
        for (let i = 0; i < n; i++) {
          const v = series[i];
          if (Number.isFinite(v)) {
            prefixSum[i + 1] = prefixSum[i] + v;
            prefixCnt[i + 1] = prefixCnt[i] + 1;
          } else {
            prefixSum[i + 1] = prefixSum[i];
            prefixCnt[i + 1] = prefixCnt[i];
          }
          const lo = Math.max(0, i - w + 1);
          const cnt = prefixCnt[i + 1] - prefixCnt[lo];
          out[i] = cnt > 0 ? (prefixSum[i + 1] - prefixSum[lo]) / cnt : NaN;
        }
        return out;
      }
      if (fn === 'zscore') {
        if (args.length !== 1) throw new ValidationError('zscore(expr) requires 1 argument.');
        const series = evalVector(args[0], table, cache);
        const finite = series.filter(Number.isFinite);
        if (finite.length < 2) return new Array<number>(n).fill(NaN);
        const mean = finite.reduce((s, v) => s + v, 0) / finite.length;
        const std = Math.sqrt(
          finite.reduce((s, v) => s + (v - mean) * (v - mean), 0) / (finite.length - 1)
        );
        if (std <= 1e-12) return new Array<number>(n).fill(0);
        return series.map((v) => (Number.isFinite(v) ? (v - mean) / std : NaN));
      }
      if (fn === 'if') {
        if (args.length !== 3) throw new ValidationError('if(cond, trueVal, falseVal) requires 3 arguments.');
        const c = evalVector(args[0], table, cache);
        const t = evalVector(args[1], table, cache);
        const f = evalVector(args[2], table, cache);
        return c.map((cv, i) => (Number.isFinite(cv) ? (cv !== 0 ? t[i] : f[i]) : NaN));
      }

      const evalArgs = args.map((a) => evalVector(a, table, cache));
      if (fn === 'min' || fn === 'max') {
        if (evalArgs.length < 2) throw new ValidationError(`${fn}() requires at least 2 arguments.`);
        return Array.from({ length: n }, (_, i) => {
          const vals = evalArgs.map((a) => a[i]);
          if (vals.some((v) => !Number.isFinite(v))) return NaN;
          return fn === 'min' ? Math.min(...vals) : Math.max(...vals);
        });
      }
      if (evalArgs.length !== 1) {
        throw new ValidationError(`Function '${fn}' expects 1 argument.`);
      }
      const x = evalArgs[0];
      switch (fn) {
        case 'abs': return x.map((v) => (Number.isFinite(v) ? Math.abs(v) : NaN));
        case 'sqrt': return x.map((v) => (Number.isFinite(v) && v >= 0 ? Math.sqrt(v) : NaN));
        case 'ln': return x.map((v) => (Number.isFinite(v) && v > 0 ? Math.log(v) : NaN));
        case 'log':
        case 'log10': return x.map((v) => (Number.isFinite(v) && v > 0 ? Math.log10(v) : NaN));
        case 'exp': return x.map((v) => (Number.isFinite(v) ? Math.exp(v) : NaN));
        case 'sin': return x.map((v) => (Number.isFinite(v) ? Math.sin(v) : NaN));
        case 'cos': return x.map((v) => (Number.isFinite(v) ? Math.cos(v) : NaN));
        case 'round': return x.map((v) => (Number.isFinite(v) ? Math.round(v) : NaN));
        default:
          throw new ValidationError(`Unsupported formula function '${fn}'.`);
      }
    }
  }
}

export function applyFormulaColumn(
  table: TabularDataset,
  newColumnName: string,
  expression: string
): TabularDataset {
  const cleanName = newColumnName.trim();
  if (!cleanName || cleanName.length > 100) {
    throw new ValidationError('Derived column name must be 1–100 characters.');
  }
  if (FORBIDDEN_IDENTIFIERS.has(cleanName)) {
    throw new ValidationError(`Forbidden column name '${cleanName}'.`);
  }
  const cleanExpr = expression.trim();
  if (!cleanExpr || cleanExpr.length > 500) {
    throw new ValidationError('Formula expression must be 1–500 characters.');
  }

  const tokens = tokenize(cleanExpr);
  const ast = new FormulaParser(tokens).parse();
  const cache = new Map<string, number[]>();
  const computed = evalVector(ast, table, cache);

  const columns = table.columns.includes(cleanName)
    ? [...table.columns]
    : [...table.columns, cleanName];

  const rows: Record<string, CellValue>[] = table.rows.map((row, idx) => {
    const val = computed[idx];
    const formatted = !Number.isFinite(val)
      ? null
      : val !== 0 && Math.abs(val) < 1e-5
        ? Number(val.toPrecision(6))
        : Number(val.toFixed(6));
    return {
      ...row,
      [cleanName]: formatted,
    };
  });

  return {
    columns,
    rows,
    badQualityCounts: table.badQualityCounts ? { ...table.badQualityCounts } : undefined,
  };
}
