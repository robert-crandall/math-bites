//! Exact rational arithmetic and canonical equation evaluation.
//!
//! All stored equations use ASCII operators (`+`, `-`, `*`, `/`, `=`) and standard
//! precedence (`*`, `/` left-to-right before `+`, `-` left-to-right). Numbers are
//! non-negative integers with no leading zeros (`0` or `[1-9][0-9]*`). Unary signs
//! and parentheses are rejected.

type Op = "+" | "-" | "*" | "/";

const I128_MIN = -(1n << 127n);
const I128_MAX = (1n << 127n) - 1n;
const U128_MAX = (1n << 128n) - 1n;
const I64_MAX = (1n << 63n) - 1n;
const OVERFLOW_ERR = "intermediate value exceeds signed 128-bit integer limit";

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

function err<T = never>(error: string): Result<T> {
  return { ok: false, error };
}

function absBigInt(x: bigint): bigint {
  return x < 0n ? -x : x;
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = absBigInt(a);
  let y = absBigInt(b);
  while (y !== 0n) {
    const r = x % y;
    x = y;
    y = r;
  }
  return x;
}

function isqrtBigInt(n: bigint): bigint {
  if (n < 0n) return 0n;
  if (n < 2n) return n;
  let x0 = n;
  let x1 = (x0 + 1n) >> 1n;
  while (x1 < x0) {
    x0 = x1;
    x1 = (x0 + n / x0) >> 1n;
  }
  return x0;
}

function checkI128(x: bigint): Result<bigint> {
  if (x < I128_MIN || x > I128_MAX) {
    return err(OVERFLOW_ERR);
  }
  return ok(x);
}

function checkU128(x: bigint): Result<bigint> {
  if (x < 0n || x > U128_MAX) {
    return err(OVERFLOW_ERR);
  }
  return ok(x);
}

export class Rat {
  readonly num: bigint;
  readonly den: bigint;

  constructor(num: bigint, den: bigint) {
    this.num = num;
    this.den = den;
  }

  static fromInt(n: number | bigint): Rat {
    return new Rat(BigInt(n), 1n);
  }

  private static fromSignAndAbs(neg: boolean, num: bigint, den: bigint): Result<Rat> {
    if (den > I128_MAX) return err(OVERFLOW_ERR);
    let signedNum: bigint;
    if (neg) {
      if (num === 1n << 127n) {
        signedNum = I128_MIN;
      } else if (num > I128_MAX) {
        return err(OVERFLOW_ERR);
      } else {
        signedNum = -num;
      }
    } else {
      if (num > I128_MAX) return err(OVERFLOW_ERR);
      signedNum = num;
    }
    return ok(new Rat(signedNum, den));
  }

  static reduced(num: bigint, den: bigint): Result<Rat> {
    if (den === 0n) {
      return err("division by zero");
    }
    if (num === 0n) {
      return ok(new Rat(0n, 1n));
    }
    const neg = (num < 0n) !== (den < 0n);
    const n = absBigInt(num);
    const d = absBigInt(den);
    const g = gcdBigInt(n, d);
    return Rat.fromSignAndAbs(neg, n / g, d / g);
  }

  equals(other: Rat): boolean {
    return this.num === other.num && this.den === other.den;
  }

  add(rhs: Rat): Result<Rat> {
    const g = gcdBigInt(this.den, rhs.den);
    const a = checkI128(this.num * (rhs.den / g));
    if (!a.ok) return a;
    const b = checkI128(rhs.num * (this.den / g));
    if (!b.ok) return b;
    const num = checkI128(a.value + b.value);
    if (!num.ok) return num;
    const den = checkI128((this.den / g) * rhs.den);
    if (!den.ok) return den;
    return Rat.reduced(num.value, den.value);
  }

  sub(rhs: Rat): Result<Rat> {
    const g = gcdBigInt(this.den, rhs.den);
    const a = checkI128(this.num * (rhs.den / g));
    if (!a.ok) return a;
    const b = checkI128(rhs.num * (this.den / g));
    if (!b.ok) return b;
    const num = checkI128(a.value - b.value);
    if (!num.ok) return num;
    const den = checkI128((this.den / g) * rhs.den);
    if (!den.ok) return den;
    return Rat.reduced(num.value, den.value);
  }

  private mulParts(bNum: bigint, bDen: bigint): Result<Rat> {
    if (this.num === 0n || bNum === 0n) {
      return ok(new Rat(0n, 1n));
    }
    const aNum = absBigInt(this.num);
    const aDen = absBigInt(this.den);
    const bN = absBigInt(bNum);
    const bD = absBigInt(bDen);
    const g1 = gcdBigInt(aNum, bD);
    const g2 = gcdBigInt(bN, aDen);
    const num = checkU128((aNum / g1) * (bN / g2));
    if (!num.ok) return num;
    const den = checkU128((aDen / g2) * (bD / g1));
    if (!den.ok) return den;
    const neg = ((this.num < 0n) !== (bNum < 0n)) !== (bDen < 0n);
    return Rat.fromSignAndAbs(neg, num.value, den.value);
  }

  mul(rhs: Rat): Result<Rat> {
    return this.mulParts(rhs.num, rhs.den);
  }

  div(rhs: Rat): Result<Rat> {
    if (rhs.num === 0n) {
      return err("division by zero");
    }
    return this.mulParts(rhs.den, rhs.num);
  }

  powInt(exp: number): Result<Rat> {
    if (!Number.isInteger(exp) || Math.abs(exp) > 32) {
      return err("exponent magnitude exceeds limit (32)");
    }
    if (exp === 0) {
      if (this.num === 0n) {
        return err("0^0 is undefined");
      }
      return ok(Rat.fromInt(1));
    }
    let base: Rat = this;
    let e = exp;
    if (exp < 0) {
      if (this.num === 0n) {
        return err("division by zero in negative exponent");
      }
      const inv = Rat.reduced(this.den, this.num);
      if (!inv.ok) return inv;
      base = inv.value;
      e = -exp;
    }
    const num = checkedPowI128(base.num, e);
    if (!num.ok) return num;
    const den = checkedPowI128(base.den, e);
    if (!den.ok) return den;
    return Rat.reduced(num.value, den.value);
  }

  sqrtExact(): Result<Rat> {
    if (this.num < 0n) {
      return err("square root of a negative number is not allowed");
    }
    const sn = isqrtBigInt(this.num);
    const sd = isqrtBigInt(this.den);
    if (sn * sn !== this.num || sd * sd !== this.den) {
      return err("square root must evaluate to an exact rational number");
    }
    return ok(new Rat(sn, sd));
  }

  factorial(): Result<Rat> {
    if (this.den !== 1n || this.num < 0n) {
      return err("factorial requires a non-negative integer");
    }
    if (this.num > 20n) {
      return err("factorial input exceeds limit (20!)");
    }
    let acc = 1n;
    for (let k = 2n; k <= this.num; k += 1n) {
      acc *= k;
      if (acc > I128_MAX) return err(OVERFLOW_ERR);
    }
    return ok(new Rat(acc, 1n));
  }

  formatDisplay(): string {
    return this.den === 1n ? this.num.toString() : `${this.num}/${this.den}`;
  }
}

function checkedPowI128(base: bigint, exp: number): Result<bigint> {
  let acc = 1n;
  let b = base;
  let e = exp;
  while (e > 0) {
    if ((e & 1) === 1) {
      acc *= b;
      if (acc < I128_MIN || acc > I128_MAX) return err(OVERFLOW_ERR);
    }
    e >>= 1;
    if (e > 0) {
      b *= b;
      if (b < I128_MIN || b > I128_MAX) return err(OVERFLOW_ERR);
    }
  }
  return ok(acc);
}

export function parseCanonicalNonnegInt(token: string): Result<number> {
  if (token.length === 0) {
    return err("empty number");
  }
  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i);
    if (code < 48 || code > 57) {
      return err(`invalid integer token '${token}'`);
    }
  }
  if (token.length > 1 && token.charCodeAt(0) === 48) {
    return err(`leading zeros are not allowed in '${token}'`);
  }
  const big = BigInt(token);
  if (big > I64_MAX || big > BigInt(Number.MAX_SAFE_INTEGER)) {
    return err(`number '${token}' is out of range`);
  }
  return ok(Number(big));
}

function parseOp(token: string): Op | null {
  if (token === "+" || token === "-" || token === "*" || token === "/") {
    return token;
  }
  return null;
}

function evalLhs(nums: number[], ops: Op[]): Result<Rat> {
  if (ops.length === 0) {
    return err("left-hand side must contain at least one operator");
  }
  if (nums.length !== ops.length + 1) {
    return err("mismatched operands and operators");
  }

  // Pass 1: evaluate `*` and `/` left-to-right.
  const terms: Rat[] = [Rat.fromInt(nums[0])];
  const addOps: Op[] = [];

  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    const rhs = Rat.fromInt(nums[i + 1]);
    if (op === "*") {
      const last = terms.pop()!;
      const res = last.mul(rhs);
      if (!res.ok) return res;
      terms.push(res.value);
    } else if (op === "/") {
      const last = terms.pop()!;
      const res = last.div(rhs);
      if (!res.ok) return res;
      terms.push(res.value);
    } else {
      addOps.push(op);
      terms.push(rhs);
    }
  }

  // Pass 2: evaluate `+` and `-` left-to-right.
  let acc = terms[0];
  for (let i = 0; i < addOps.length; i += 1) {
    const res = addOps[i] === "+" ? acc.add(terms[i + 1]) : acc.sub(terms[i + 1]);
    if (!res.ok) return res;
    acc = res.value;
  }
  return ok(acc);
}

/**
 * Evaluate a contiguous ASCII equation string like `"12+3*4=24"`.
 * Returns the exact integer RHS if the equation is syntactically valid and true.
 */
export function evaluateEquationStr(input: string): Result<number> {
  if (input.length === 0) {
    return err("equation cannot be empty");
  }
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    const isDigit = c >= 48 && c <= 57;
    const isSym = c === 43 || c === 45 || c === 42 || c === 47 || c === 61;
    if (!isDigit && !isSym) {
      return err(
        `equation '${input}' contains invalid characters (use ASCII 0-9, +, -, *, /, =)`,
      );
    }
  }

  const eqIdx = input.indexOf("=");
  if (eqIdx === -1) {
    return err(`equation '${input}' must contain '='`);
  }
  if (input.indexOf("=", eqIdx + 1) !== -1) {
    return err(`equation '${input}' must contain only one '='`);
  }

  const lhs = input.slice(0, eqIdx);
  const rhs = input.slice(eqIdx + 1);
  if (lhs.length === 0 || rhs.length === 0) {
    return err(`equation '${input}' has an empty side`);
  }

  const rhsRes = parseCanonicalNonnegInt(rhs);
  if (!rhsRes.ok) return rhsRes;
  const rhsVal = rhsRes.value;

  const nums: number[] = [];
  const ops: Op[] = [];
  let start = 0;
  for (let idx = 0; idx < lhs.length; idx += 1) {
    const ch = lhs[idx];
    const op = parseOp(ch);
    if (op !== null) {
      if (idx === start) {
        return err(`equation '${input}' has an operator in an invalid position`);
      }
      const nRes = parseCanonicalNonnegInt(lhs.slice(start, idx));
      if (!nRes.ok) return nRes;
      nums.push(nRes.value);
      ops.push(op);
      start = idx + 1;
    }
  }
  if (start >= lhs.length) {
    return err(`equation '${input}' ends with an operator before '='`);
  }
  const lastNum = parseCanonicalNonnegInt(lhs.slice(start));
  if (!lastNum.ok) return lastNum;
  nums.push(lastNum.value);

  const lhsRes = evalLhs(nums, ops);
  if (!lhsRes.ok) return lhsRes;
  const lhsVal = lhsRes.value;
  if (lhsVal.den !== 1n || lhsVal.num !== BigInt(rhsVal)) {
    return err(
      `equation '${input}' is false (left-hand side evaluates to ${lhsVal.num}/${lhsVal.den}, expected ${rhsVal})`,
    );
  }
  return ok(rhsVal);
}

/**
 * Evaluate a token-segmented equation like `["12", "+", "3", "*", "4", "=", "24"]`.
 * Each token is atomic so adjacent number cells never silently merge into one integer.
 */
export function evaluateEquationTokens(tokens: readonly string[]): Result<number> {
  if (tokens.length < 5) {
    return err(
      `equation run ${JSON.stringify(tokens)} must have at least 5 tokens (num op num = num)`,
    );
  }
  let eqIdx = -1;
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i] === "=") {
      if (eqIdx !== -1) {
        return err(`equation run ${JSON.stringify(tokens)} must contain exactly one '='`);
      }
      eqIdx = i;
    }
  }
  if (eqIdx === -1) {
    return err(`equation run ${JSON.stringify(tokens)} must contain exactly one '='`);
  }
  if (eqIdx !== tokens.length - 2) {
    return err(`equation run ${JSON.stringify(tokens)} must end with '= <number>'`);
  }

  const rhsRes = parseCanonicalNonnegInt(tokens[tokens.length - 1]);
  if (!rhsRes.ok) return rhsRes;
  const rhsVal = rhsRes.value;

  const lhsLen = eqIdx;
  if (lhsLen < 3 || lhsLen % 2 === 0) {
    return err(
      `equation run ${JSON.stringify(tokens)} must alternate numbers and operators before '='`,
    );
  }

  const nums: number[] = [];
  const ops: Op[] = [];
  for (let idx = 0; idx < lhsLen; idx += 1) {
    const tok = tokens[idx];
    if (idx % 2 === 0) {
      const nRes = parseCanonicalNonnegInt(tok);
      if (!nRes.ok) return nRes;
      nums.push(nRes.value);
    } else {
      const op = parseOp(tok);
      if (op === null) {
        return err(`expected operator (+, -, *, /) at position ${idx}, got '${tok}'`);
      }
      ops.push(op);
    }
  }

  const lhsRes = evalLhs(nums, ops);
  if (!lhsRes.ok) return lhsRes;
  const lhsVal = lhsRes.value;
  if (lhsVal.den !== 1n || lhsVal.num !== BigInt(rhsVal)) {
    return err(
      `equation run ${JSON.stringify(tokens)} is false (evaluates to ${lhsVal.num}/${lhsVal.den}, expected ${rhsVal})`,
    );
  }
  return ok(rhsVal);
}
