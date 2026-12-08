import { Rat, type Result } from "./expr.ts";
import {
  hasOnlyKeys,
  isPlainObject,
  isSafeNonNegInt,
  PlayError,
  simpleOutcome,
  verifyError,
  type Difficulty,
  type Make1Puzzle,
  type Make1Solution,
  type Make1State,
  type PlayAction,
  type PlayOutcome,
  type VerifyError,
} from "./types.ts";

export const MIN_NUMBER = 1;
export const MAX_NUMBER = 10;
export const MAX_EXPR_BYTES = 128;
export const MAX_TOKENS = 40;
export const MAX_PAREN_DEPTH = 16;

const I32_MIN = -2147483648n;
const I32_MAX = 2147483647n;

export function expectedMake1NumberCount(difficulty: Difficulty): number {
  return difficulty === "hard" ? 5 : 4;
}

export function parseMake1Puzzle(raw: unknown): Make1Puzzle | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["numbers"]) !== null) return null;
  if (!Array.isArray(raw.numbers)) return null;
  const numbers: number[] = [];
  for (const n of raw.numbers) {
    if (!isSafeNonNegInt(n) || n > 255) return null;
    numbers.push(n);
  }
  return { numbers };
}

export function parseMake1Solution(raw: unknown): Make1Solution | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["expression"]) !== null) return null;
  if (typeof raw.expression !== "string") return null;
  return { expression: raw.expression };
}

export function parseMake1State(raw: unknown, puzzle: Make1Puzzle): Make1State | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["tokens"]) !== null) return null;
  const tokens: string[] = [];
  if (raw.tokens !== undefined) {
    if (!Array.isArray(raw.tokens)) return null;
    for (const t of raw.tokens) {
      if (typeof t !== "string") return null;
      tokens.push(t);
    }
  }
  const res = validateMake1DraftTokens(puzzle, tokens);
  if (!res.ok) return null;
  return { tokens };
}

type Tok =
  | { kind: "num"; value: number }
  | { kind: "+" | "-" | "*" | "/" | "^" | "sqrt" | "!" | "(" | ")" };

function parseNumberToken(s: string): Result<number> {
  if (s.length === 0) {
    return { ok: false, error: `invalid number token '${s}'` };
  }
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code < 48 || code > 57) {
      return { ok: false, error: `invalid number token '${s}'` };
    }
  }
  if (s.length > 1 && s.charCodeAt(0) === 48) {
    return { ok: false, error: `leading zeros are not allowed in '${s}'` };
  }
  const val = Number(s);
  if (!Number.isInteger(val) || val < MIN_NUMBER || val > MAX_NUMBER) {
    return {
      ok: false,
      error: `number ${s} is out of range (${MIN_NUMBER}..=${MAX_NUMBER})`,
    };
  }
  return { ok: true, value: val };
}

function parseSingleToken(raw: string): Result<Tok> {
  switch (raw) {
    case "+":
    case "-":
    case "*":
    case "/":
    case "^":
    case "sqrt":
    case "!":
    case "(":
    case ")":
      return { ok: true, value: { kind: raw } };
    default: {
      const n = parseNumberToken(raw);
      if (!n.ok) return n;
      return { ok: true, value: { kind: "num", value: n.value } };
    }
  }
}

function isAsciiDigit(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

function isAsciiAlpha(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

function utf8ByteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

/**
 * Lex an expression string into canonical ASCII atomic tokens.
 * Accepts both ASCII `sqrt` and Unicode `√` in input, normalizing `√` to `"sqrt"`.
 */
export function lexMake1Expression(input: string): Result<string[]> {
  if (input.trim().length === 0) {
    return { ok: false, error: "expression cannot be empty" };
  }
  if (utf8ByteLength(input) > MAX_EXPR_BYTES) {
    return { ok: false, error: `expression exceeds maximum length (${MAX_EXPR_BYTES} bytes)` };
  }

  const tokens: string[] = [];
  const chars = Array.from(input);
  let i = 0;

  while (i < chars.length) {
    const ch = chars[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (isAsciiDigit(ch)) {
      let buf = "";
      while (i < chars.length && isAsciiDigit(chars[i])) {
        buf += chars[i];
        i += 1;
      }
      const n = parseNumberToken(buf);
      if (!n.ok) return n;
      tokens.push(String(n.value));
      continue;
    }
    if (ch === "√") {
      i += 1;
      tokens.push("sqrt");
      continue;
    }
    if (isAsciiAlpha(ch)) {
      let word = "";
      while (i < chars.length && isAsciiAlpha(chars[i])) {
        word += chars[i];
        i += 1;
      }
      if (word === "sqrt") {
        tokens.push(word);
        continue;
      }
      return { ok: false, error: `unknown identifier '${word}' (only 'sqrt' is allowed)` };
    }
    if (
      ch === "+" ||
      ch === "-" ||
      ch === "*" ||
      ch === "/" ||
      ch === "^" ||
      ch === "!" ||
      ch === "(" ||
      ch === ")"
    ) {
      i += 1;
      tokens.push(ch);
      continue;
    }
    return {
      ok: false,
      error: `unsupported character '${ch}' (use 1-10, +, -, *, /, ^, sqrt, !, (, ))`,
    };
  }

  if (tokens.length === 0) {
    return { ok: false, error: "expression cannot be empty" };
  }
  if (tokens.length > MAX_TOKENS) {
    return { ok: false, error: `expression exceeds maximum token count (${MAX_TOKENS})` };
  }
  return { ok: true, value: tokens };
}

function checkNumberUsage(
  puzzle: Make1Puzzle,
  tokens: readonly Tok[],
  requireAll: boolean,
): Result<void> {
  const available = new Map<number, number>();
  for (const n of puzzle.numbers) {
    available.set(n, (available.get(n) ?? 0) + 1);
  }

  const used = new Map<number, number>();
  for (const tok of tokens) {
    if (tok.kind === "num") {
      const limit = available.get(tok.value) ?? 0;
      if (limit === 0) {
        return { ok: false, error: `number ${tok.value} is not in this puzzle` };
      }
      const count = (used.get(tok.value) ?? 0) + 1;
      used.set(tok.value, count);
      if (count > limit) {
        return { ok: false, error: `number ${tok.value} used more than ${limit} time(s)` };
      }
    }
  }

  if (requireAll) {
    const missing: string[] = [];
    const sortedNums = Array.from(available.keys()).sort((a, b) => a - b);
    for (const n of sortedNums) {
      const limit = available.get(n)!;
      const count = used.get(n) ?? 0;
      for (let k = count; k < limit; k += 1) {
        missing.push(String(n));
      }
    }
    if (missing.length > 0) {
      return { ok: false, error: `use every number once (missing: ${missing.join(", ")})` };
    }
  }

  return { ok: true, value: undefined };
}

class Make1Parser {
  private readonly tokens: readonly Tok[];
  pos = 0;
  depth = 0;

  constructor(tokens: readonly Tok[]) {
    this.tokens = tokens;
  }

  private peek(): Tok | undefined {
    return this.tokens[this.pos];
  }

  private next(): Tok | undefined {
    const tok = this.tokens[this.pos];
    if (tok !== undefined) this.pos += 1;
    return tok;
  }

  // expr := term (('+' | '-') term)*
  parseExpr(): Result<Rat> {
    let accRes = this.parseTerm();
    if (!accRes.ok) return accRes;
    let acc = accRes.value;

    while (true) {
      const p = this.peek();
      if (!p || (p.kind !== "+" && p.kind !== "-")) break;
      this.next();
      const rhsRes = this.parseTerm();
      if (!rhsRes.ok) return rhsRes;
      accRes = p.kind === "+" ? acc.add(rhsRes.value) : acc.sub(rhsRes.value);
      if (!accRes.ok) return accRes;
      acc = accRes.value;
    }
    return { ok: true, value: acc };
  }

  // term := power (('*' | '/') power)*
  private parseTerm(): Result<Rat> {
    let accRes = this.parsePower();
    if (!accRes.ok) return accRes;
    let acc = accRes.value;

    while (true) {
      const p = this.peek();
      if (!p || (p.kind !== "*" && p.kind !== "/")) break;
      this.next();
      const rhsRes = this.parsePower();
      if (!rhsRes.ok) return rhsRes;
      accRes = p.kind === "*" ? acc.mul(rhsRes.value) : acc.div(rhsRes.value);
      if (!accRes.ok) return accRes;
      acc = accRes.value;
    }
    return { ok: true, value: acc };
  }

  // power := unary ('^' power)? (right-associative)
  private parsePower(): Result<Rat> {
    const baseRes = this.parseUnary();
    if (!baseRes.ok) return baseRes;
    if (this.peek()?.kind === "^") {
      this.next();
      const expRes = this.parsePower();
      if (!expRes.ok) return expRes;
      const expRat = expRes.value;
      if (expRat.den !== 1n) {
        return { ok: false, error: "exponents must be whole integers" };
      }
      if (expRat.num < I32_MIN || expRat.num > I32_MAX) {
        return { ok: false, error: "exponent magnitude exceeds limit (32)" };
      }
      return baseRes.value.powInt(Number(expRat.num));
    }
    return baseRes;
  }

  // unary := 'sqrt' unary | postfix
  private parseUnary(): Result<Rat> {
    if (this.peek()?.kind === "sqrt") {
      this.next();
      const inner = this.parseUnary();
      if (!inner.ok) return inner;
      return inner.value.sqrtExact();
    }
    return this.parsePostfix();
  }

  // postfix := primary '!'*
  private parsePostfix(): Result<Rat> {
    let valRes = this.parsePrimary();
    if (!valRes.ok) return valRes;
    while (this.peek()?.kind === "!") {
      this.next();
      valRes = valRes.value.factorial();
      if (!valRes.ok) return valRes;
    }
    return valRes;
  }

  // primary := NUMBER | '(' expr ')'
  private parsePrimary(): Result<Rat> {
    const tok = this.next();
    if (!tok) {
      return { ok: false, error: "incomplete expression" };
    }
    if (tok.kind === "num") {
      return { ok: true, value: Rat.fromInt(tok.value) };
    }
    if (tok.kind === "(") {
      this.depth += 1;
      if (this.depth > MAX_PAREN_DEPTH) {
        return {
          ok: false,
          error: `parentheses nesting exceeds limit (${MAX_PAREN_DEPTH})`,
        };
      }
      const val = this.parseExpr();
      if (!val.ok) return val;
      if (this.next()?.kind !== ")") {
        return { ok: false, error: "unclosed '(' - missing matching ')'" };
      }
      this.depth -= 1;
      return val;
    }
    if (tok.kind === "-") {
      return { ok: false, error: "unary minus is not allowed; use binary subtraction" };
    }
    if (tok.kind === ")") {
      return { ok: false, error: "unexpected ')'" };
    }
    return { ok: false, error: "expected a number, '(', or '√'" };
  }
}

export function evaluateMake1Tokens(
  puzzle: Make1Puzzle,
  rawTokens: readonly string[],
): Result<Rat> {
  if (rawTokens.length === 0) {
    return { ok: false, error: "expression cannot be empty" };
  }
  if (rawTokens.length > MAX_TOKENS) {
    return { ok: false, error: `expression exceeds maximum token count (${MAX_TOKENS})` };
  }
  const tokens: Tok[] = [];
  for (const s of rawTokens) {
    const t = parseSingleToken(s);
    if (!t.ok) return t;
    tokens.push(t.value);
  }
  const usage = checkNumberUsage(puzzle, tokens, true);
  if (!usage.ok) return usage;

  const parser = new Make1Parser(tokens);
  const val = parser.parseExpr();
  if (!val.ok) return val;
  if (parser.pos !== tokens.length) {
    return { ok: false, error: "unexpected trailing token (operators must be explicit)" };
  }
  return val;
}

function isAscii(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    if (s.charCodeAt(i) > 127) return false;
  }
  return true;
}

export function verifyMake1(
  puzzle: Make1Puzzle,
  solution: Make1Solution,
  difficulty: Difficulty,
): VerifyError[] {
  const errors: VerifyError[] = [];
  const expectedLen = expectedMake1NumberCount(difficulty);

  if (puzzle.numbers.length !== expectedLen) {
    errors.push(
      verifyError(
        "/puzzleData/numbers",
        "invalid_numbers_count",
        `Make 1 (${difficulty}) requires exactly ${expectedLen} numbers, got ${puzzle.numbers.length}`,
      ),
    );
  }
  for (let idx = 0; idx < puzzle.numbers.length; idx += 1) {
    const n = puzzle.numbers[idx];
    if (n < MIN_NUMBER || n > MAX_NUMBER) {
      errors.push(
        verifyError(
          `/puzzleData/numbers/${idx}`,
          "number_out_of_range",
          `starting number must be in ${MIN_NUMBER}..=${MAX_NUMBER}, got ${n}`,
        ),
      );
    }
  }
  if (!isAscii(solution.expression)) {
    errors.push(
      verifyError(
        "/solutionData/expression",
        "non_ascii_expression",
        "solutionData.expression must use canonical ASCII (use 'sqrt' instead of '√', '*' instead of '×', '/' instead of '÷', '-' instead of '−')",
      ),
    );
  }
  if (errors.length > 0) return errors;

  const lexed = lexMake1Expression(solution.expression);
  if (!lexed.ok) {
    errors.push(verifyError("/solutionData/expression", "invalid_expression", lexed.error));
    return errors;
  }

  const evalRes = evaluateMake1Tokens(puzzle, lexed.value);
  if (!evalRes.ok) {
    errors.push(verifyError("/solutionData/expression", "invalid_expression", evalRes.error));
  } else if (!evalRes.value.equals(Rat.fromInt(1))) {
    errors.push(
      verifyError(
        "/solutionData/expression",
        "target_not_one",
        `expression '${solution.expression}' evaluates to ${evalRes.value.formatDisplay()}, expected 1`,
      ),
    );
  }
  return errors;
}

export function initialMake1State(_puzzle: Make1Puzzle): Make1State {
  return { tokens: [] };
}

export function validateMake1DraftTokens(
  puzzle: Make1Puzzle,
  rawTokens: readonly string[],
): Result<void> {
  if (rawTokens.length > MAX_TOKENS) {
    return { ok: false, error: `expression exceeds maximum token count (${MAX_TOKENS})` };
  }
  const tokens: Tok[] = [];
  for (const s of rawTokens) {
    const t = parseSingleToken(s);
    if (!t.ok) return t;
    tokens.push(t.value);
  }
  return checkNumberUsage(puzzle, tokens, false);
}

function witnessOperatorClue(solution: Make1Solution): string {
  const lexed = lexMake1Expression(solution.expression);
  if (!lexed.ok) {
    return "Combine every number once to reach 1.";
  }
  const ops: string[] = [];
  const pushUnique = (sym: string) => {
    if (!ops.includes(sym)) ops.push(sym);
  };
  for (const tok of lexed.value) {
    switch (tok) {
      case "+":
        pushUnique("+");
        break;
      case "-":
        pushUnique("−");
        break;
      case "*":
        pushUnique("×");
        break;
      case "/":
        pushUnique("÷");
        break;
      case "^":
        pushUnique("^");
        break;
      case "sqrt":
        pushUnique("√");
        break;
      case "!":
        pushUnique("!");
        break;
      case "(":
      case ")":
        pushUnique("( )");
        break;
    }
  }
  return ops.length === 0
    ? "Combine every number once to reach 1."
    : `One solution uses: ${ops.join("  ")}`;
}

export function applyMake1Action(
  puzzle: Make1Puzzle,
  solution: Make1Solution,
  state: Make1State,
  action: PlayAction,
): [Make1State, PlayOutcome] {
  const next: Make1State = { tokens: [...state.tokens] };

  switch (action.action) {
    case "save_state": {
      const raw = action.stateData;
      if (!isPlainObject(raw) || hasOnlyKeys(raw, ["tokens"]) !== null) {
        throw PlayError.badRequest("invalid make_1 state");
      }
      const tokens: string[] = [];
      if (raw.tokens !== undefined) {
        if (!Array.isArray(raw.tokens)) {
          throw PlayError.badRequest("invalid make_1 state");
        }
        for (const t of raw.tokens) {
          if (typeof t !== "string") throw PlayError.badRequest("invalid make_1 state");
          tokens.push(t);
        }
      }
      const valid = validateMake1DraftTokens(puzzle, tokens);
      if (!valid.ok) {
        throw PlayError.badRequest(valid.error);
      }
      const evalRes = evaluateMake1Tokens(puzzle, tokens);
      const solved = evalRes.ok && evalRes.value.equals(Rat.fromInt(1));
      return [{ tokens }, simpleOutcome(solved ? "solved" : "in_progress")];
    }
    case "check": {
      const out = simpleOutcome("in_progress");
      out.checksDelta = 1;
      if (next.tokens.length === 0) {
        out.hintMessage = "Build an expression using every number once to equal 1.";
        return [next, out];
      }
      const evalRes = evaluateMake1Tokens(puzzle, next.tokens);
      if (evalRes.ok) {
        if (evalRes.value.equals(Rat.fromInt(1))) {
          out.status = "solved";
          out.hintMessage = "Equals 1!";
        } else {
          out.hintMessage = `Evaluates to ${evalRes.value.formatDisplay()} (target is 1)`;
        }
      } else {
        out.hintMessage = evalRes.error;
      }
      return [next, out];
    }
    case "hint": {
      const out = simpleOutcome("in_progress");
      out.hintsDelta = 1;
      out.hintMessage = witnessOperatorClue(solution);
      return [next, out];
    }
    case "reset": {
      const prev: Make1State = { tokens: [...state.tokens] };
      const out = simpleOutcome("in_progress");
      out.previousStateData = prev;
      return [initialMake1State(puzzle), out];
    }
    case "give_up":
      return [next, simpleOutcome("given_up")];
    default:
      throw PlayError.badRequest("unsupported action for make_1");
  }
}
