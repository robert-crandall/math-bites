//! Exact rational arithmetic and canonical equation evaluation.
//!
//! All stored equations use ASCII operators (`+`, `-`, `*`, `/`, `=`) and standard
//! precedence (`*`, `/` left-to-right before `+`, `-` left-to-right). Numbers are
//! non-negative integers with no leading zeros (`0` or `[1-9][0-9]*`). Unary signs
//! and parentheses are rejected.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Op {
    Add,
    Sub,
    Mul,
    Div,
}

const OVERFLOW_ERR: &str = "intermediate value exceeds signed 128-bit integer limit";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Rat {
    pub(crate) num: i128,
    pub(crate) den: i128,
}

impl Rat {
    pub(crate) fn from_int(n: i64) -> Self {
        Self {
            num: i128::from(n),
            den: 1,
        }
    }

    fn from_sign_and_abs(neg: bool, num: u128, den: u128) -> Result<Self, String> {
        let den = i128::try_from(den).map_err(|_| OVERFLOW_ERR)?;
        let num = if neg {
            if num == 1u128 << 127 {
                i128::MIN
            } else {
                -i128::try_from(num).map_err(|_| OVERFLOW_ERR)?
            }
        } else {
            i128::try_from(num).map_err(|_| OVERFLOW_ERR)?
        };
        Ok(Self { num, den })
    }

    pub(crate) fn reduced(num: i128, den: i128) -> Result<Self, String> {
        if den == 0 {
            return Err("division by zero".to_string());
        }
        if num == 0 {
            return Ok(Self { num: 0, den: 1 });
        }
        let neg = (num < 0) ^ (den < 0);
        let n = num.unsigned_abs();
        let d = den.unsigned_abs();
        let g = gcd(n, d);
        Self::from_sign_and_abs(neg, n / g, d / g)
    }

    pub(crate) fn add(self, rhs: Self) -> Result<Self, String> {
        let g = gcd(self.den as u128, rhs.den as u128) as i128;
        let a = self.num.checked_mul(rhs.den / g).ok_or(OVERFLOW_ERR)?;
        let b = rhs.num.checked_mul(self.den / g).ok_or(OVERFLOW_ERR)?;
        let num = a.checked_add(b).ok_or(OVERFLOW_ERR)?;
        let den = (self.den / g).checked_mul(rhs.den).ok_or(OVERFLOW_ERR)?;
        Self::reduced(num, den)
    }

    pub(crate) fn sub(self, rhs: Self) -> Result<Self, String> {
        let g = gcd(self.den as u128, rhs.den as u128) as i128;
        let a = self.num.checked_mul(rhs.den / g).ok_or(OVERFLOW_ERR)?;
        let b = rhs.num.checked_mul(self.den / g).ok_or(OVERFLOW_ERR)?;
        let num = a.checked_sub(b).ok_or(OVERFLOW_ERR)?;
        let den = (self.den / g).checked_mul(rhs.den).ok_or(OVERFLOW_ERR)?;
        Self::reduced(num, den)
    }

    fn mul_parts(self, b_num: i128, b_den: i128) -> Result<Self, String> {
        if self.num == 0 || b_num == 0 {
            return Ok(Self { num: 0, den: 1 });
        }
        let (a_num, a_den) = (self.num.unsigned_abs(), self.den.unsigned_abs());
        let (b_n, b_d) = (b_num.unsigned_abs(), b_den.unsigned_abs());
        let (g1, g2) = (gcd(a_num, b_d), gcd(b_n, a_den));
        let num = (a_num / g1).checked_mul(b_n / g2).ok_or(OVERFLOW_ERR)?;
        let den = (a_den / g2).checked_mul(b_d / g1).ok_or(OVERFLOW_ERR)?;
        Self::from_sign_and_abs((self.num < 0) ^ (b_num < 0) ^ (b_den < 0), num, den)
    }

    pub(crate) fn mul(self, rhs: Self) -> Result<Self, String> {
        self.mul_parts(rhs.num, rhs.den)
    }

    pub(crate) fn div(self, rhs: Self) -> Result<Self, String> {
        if rhs.num == 0 {
            return Err("division by zero".to_string());
        }
        self.mul_parts(rhs.den, rhs.num)
    }

    pub(crate) fn pow_int(self, exp: i32) -> Result<Self, String> {
        if exp.unsigned_abs() > 32 {
            return Err("exponent magnitude exceeds limit (32)".to_string());
        }
        if exp == 0 {
            if self.num == 0 {
                return Err("0^0 is undefined".to_string());
            }
            return Ok(Self::from_int(1));
        }
        let (base, e) = if exp < 0 {
            if self.num == 0 {
                return Err("division by zero in negative exponent".to_string());
            }
            (Self::reduced(self.den, self.num)?, exp.unsigned_abs())
        } else {
            (self, exp as u32)
        };
        let num = base.num.checked_pow(e).ok_or(OVERFLOW_ERR)?;
        let den = base.den.checked_pow(e).ok_or(OVERFLOW_ERR)?;
        Self::reduced(num, den)
    }

    pub(crate) fn sqrt_exact(self) -> Result<Self, String> {
        if self.num < 0 {
            return Err("square root of a negative number is not allowed".to_string());
        }
        let n = self.num as u128;
        let d = self.den as u128;
        let sn = n.isqrt();
        let sd = d.isqrt();
        if sn * sn != n || sd * sd != d {
            return Err("square root must evaluate to an exact rational number".to_string());
        }
        Ok(Self {
            num: sn as i128,
            den: sd as i128,
        })
    }

    pub(crate) fn factorial(self) -> Result<Self, String> {
        if self.den != 1 || self.num < 0 {
            return Err("factorial requires a non-negative integer".to_string());
        }
        if self.num > 20 {
            return Err("factorial input exceeds limit (20!)".to_string());
        }
        let mut acc: i128 = 1;
        for k in 2..=self.num {
            acc = acc.checked_mul(k).ok_or(OVERFLOW_ERR)?;
        }
        Ok(Self { num: acc, den: 1 })
    }

    pub(crate) fn format_display(self) -> String {
        if self.den == 1 {
            self.num.to_string()
        } else {
            format!("{}/{}", self.num, self.den)
        }
    }
}

fn gcd(mut a: u128, mut b: u128) -> u128 {
    while b != 0 {
        let r = a % b;
        a = b;
        b = r;
    }
    a
}

pub fn parse_canonical_nonneg_int(token: &str) -> Result<i64, String> {
    if token.is_empty() {
        return Err("empty number".to_string());
    }
    if !token.bytes().all(|b| b.is_ascii_digit()) {
        return Err(format!("invalid integer token '{token}'"));
    }
    if token.len() > 1 && token.starts_with('0') {
        return Err(format!("leading zeros are not allowed in '{token}'"));
    }
    token
        .parse::<i64>()
        .map_err(|_| format!("number '{token}' is out of range"))
}

fn parse_op(token: &str) -> Option<Op> {
    match token {
        "+" => Some(Op::Add),
        "-" => Some(Op::Sub),
        "*" => Some(Op::Mul),
        "/" => Some(Op::Div),
        _ => None,
    }
}

fn eval_lhs(nums: &[i64], ops: &[Op]) -> Result<Rat, String> {
    if ops.is_empty() {
        return Err("left-hand side must contain at least one operator".to_string());
    }
    if nums.len() != ops.len() + 1 {
        return Err("mismatched operands and operators".to_string());
    }

    // Pass 1: evaluate `*` and `/` left-to-right.
    let mut terms: Vec<Rat> = Vec::with_capacity(nums.len());
    let mut add_ops: Vec<Op> = Vec::with_capacity(ops.len());
    terms.push(Rat::from_int(nums[0]));

    for (op, &next_num) in ops.iter().zip(&nums[1..]) {
        let rhs = Rat::from_int(next_num);
        match op {
            Op::Mul => {
                let last = terms.pop().expect("non-empty terms");
                terms.push(last.mul(rhs)?);
            }
            Op::Div => {
                let last = terms.pop().expect("non-empty terms");
                terms.push(last.div(rhs)?);
            }
            Op::Add | Op::Sub => {
                add_ops.push(*op);
                terms.push(rhs);
            }
        }
    }

    // Pass 2: evaluate `+` and `-` left-to-right.
    let mut acc = terms[0];
    for (op, &term) in add_ops.iter().zip(&terms[1..]) {
        acc = match op {
            Op::Add => acc.add(term)?,
            Op::Sub => acc.sub(term)?,
            Op::Mul | Op::Div => unreachable!(),
        };
    }
    Ok(acc)
}

/// Evaluate a contiguous ASCII equation string like `"12+3*4=24"`.
/// Returns the exact integer RHS if the equation is syntactically valid and true.
pub fn evaluate_equation_str(input: &str) -> Result<i64, String> {
    if input.is_empty() {
        return Err("equation cannot be empty".to_string());
    }
    if !input
        .bytes()
        .all(|b| b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'*' | b'/' | b'='))
    {
        return Err(format!(
            "equation '{input}' contains invalid characters (use ASCII 0-9, +, -, *, /, =)"
        ));
    }

    let mut parts = input.split('=');
    let lhs = parts.next().unwrap_or("");
    let rhs = parts
        .next()
        .ok_or_else(|| format!("equation '{input}' must contain '='"))?;
    if parts.next().is_some() {
        return Err(format!("equation '{input}' must contain only one '='"));
    }
    if lhs.is_empty() || rhs.is_empty() {
        return Err(format!("equation '{input}' has an empty side"));
    }

    let rhs_val = parse_canonical_nonneg_int(rhs)?;

    let mut nums = Vec::new();
    let mut ops = Vec::new();
    let mut start = 0usize;
    let bytes = lhs.as_bytes();
    for (idx, &b) in bytes.iter().enumerate() {
        if matches!(b, b'+' | b'-' | b'*' | b'/') {
            if idx == start {
                return Err(format!(
                    "equation '{input}' has an operator in an invalid position"
                ));
            }
            nums.push(parse_canonical_nonneg_int(&lhs[start..idx])?);
            ops.push(parse_op(&lhs[idx..=idx]).expect("valid op"));
            start = idx + 1;
        }
    }
    if start >= lhs.len() {
        return Err(format!(
            "equation '{input}' ends with an operator before '='"
        ));
    }
    nums.push(parse_canonical_nonneg_int(&lhs[start..])?);

    let lhs_val = eval_lhs(&nums, &ops)?;
    if lhs_val.den != 1 || lhs_val.num != i128::from(rhs_val) {
        return Err(format!(
            "equation '{input}' is false (left-hand side evaluates to {}/{}, expected {rhs_val})",
            lhs_val.num, lhs_val.den
        ));
    }
    Ok(rhs_val)
}

/// Evaluate a token-segmented equation like `["12", "+", "3", "*", "4", "=", "24"]`.
/// Each token is atomic so adjacent number cells never silently merge into one integer.
pub fn evaluate_equation_tokens(tokens: &[&str]) -> Result<i64, String> {
    if tokens.len() < 5 {
        return Err(format!(
            "equation run {:?} must have at least 5 tokens (num op num = num)",
            tokens
        ));
    }
    let eq_positions: Vec<usize> = tokens
        .iter()
        .enumerate()
        .filter_map(|(i, &t)| (t == "=").then_some(i))
        .collect();
    if eq_positions.len() != 1 {
        return Err(format!(
            "equation run {:?} must contain exactly one '='",
            tokens
        ));
    }
    let eq_idx = eq_positions[0];
    if eq_idx != tokens.len() - 2 {
        return Err(format!(
            "equation run {:?} must end with '= <number>'",
            tokens
        ));
    }
    let rhs_val = parse_canonical_nonneg_int(tokens[tokens.len() - 1])?;

    let lhs = &tokens[..eq_idx];
    if lhs.len() < 3 || lhs.len().is_multiple_of(2) {
        return Err(format!(
            "equation run {:?} must alternate numbers and operators before '='",
            tokens
        ));
    }

    let mut nums = Vec::with_capacity(lhs.len().div_ceil(2));
    let mut ops = Vec::with_capacity(lhs.len() / 2);
    for (idx, &tok) in lhs.iter().enumerate() {
        if idx % 2 == 0 {
            nums.push(parse_canonical_nonneg_int(tok)?);
        } else {
            let op = parse_op(tok).ok_or_else(|| {
                format!("expected operator (+, -, *, /) at position {idx}, got '{tok}'")
            })?;
            ops.push(op);
        }
    }

    let lhs_val = eval_lhs(&nums, &ops)?;
    if lhs_val.den != 1 || lhs_val.num != i128::from(rhs_val) {
        return Err(format!(
            "equation run {:?} is false (evaluates to {}/{}, expected {rhs_val})",
            tokens, lhs_val.num, lhs_val.den
        ));
    }
    Ok(rhs_val)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_precedence_and_rationals() {
        assert_eq!(evaluate_equation_str("2+3*4=14").unwrap(), 14);
        assert_eq!(evaluate_equation_str("10-6/2=7").unwrap(), 7);
        assert_eq!(evaluate_equation_str("3/2*4=6").unwrap(), 6);
        assert_eq!(evaluate_equation_str("0+9*0=0").unwrap(), 0);
        assert_eq!(
            evaluate_equation_tokens(&["12", "+", "3", "*", "4", "=", "24"]).unwrap(),
            24
        );
    }

    #[test]
    fn rejects_invalid_syntax_and_math() {
        assert!(evaluate_equation_str("2+3*4=20").is_err());
        assert!(evaluate_equation_str("05+1=6").is_err());
        assert!(evaluate_equation_str("-1+2=1").is_err());
        assert!(evaluate_equation_str("5=5").is_err());
        assert!(evaluate_equation_str("6/0=0").is_err());
        assert!(evaluate_equation_str("2×3=6").is_err());
        assert!(evaluate_equation_str("1+2=3=3").is_err());
        assert!(evaluate_equation_tokens(&["1", "2", "+", "3", "=", "15"]).is_err());
        assert!(evaluate_equation_tokens(&["3", "+", "4"]).is_err());
    }

    #[test]
    fn rat_pow_sqrt_and_factorial() {
        assert_eq!(Rat::from_int(2).pow_int(3).unwrap(), Rat::from_int(8));
        assert_eq!(
            Rat::from_int(2).pow_int(-2).unwrap(),
            Rat::reduced(1, 4).unwrap()
        );
        assert_eq!(Rat::from_int(5).pow_int(0).unwrap(), Rat::from_int(1));
        assert!(Rat::from_int(0).pow_int(0).is_err());
        assert!(Rat::from_int(0).pow_int(-1).is_err());
        assert!(Rat::from_int(2).pow_int(33).is_err());

        assert_eq!(Rat::from_int(9).sqrt_exact().unwrap(), Rat::from_int(3));
        assert_eq!(
            Rat::reduced(9, 4).unwrap().sqrt_exact().unwrap(),
            Rat::reduced(3, 2).unwrap()
        );
        assert!(Rat::from_int(2).sqrt_exact().is_err());
        assert!(Rat::from_int(-4).sqrt_exact().is_err());

        assert_eq!(Rat::from_int(0).factorial().unwrap(), Rat::from_int(1));
        assert_eq!(Rat::from_int(5).factorial().unwrap(), Rat::from_int(120));
        assert_eq!(
            Rat::from_int(20).factorial().unwrap(),
            Rat::from_int(2_432_902_008_176_640_000)
        );
        assert!(Rat::from_int(21).factorial().is_err());
        assert!(Rat::from_int(-1).factorial().is_err());
        assert!(Rat::reduced(3, 2).unwrap().factorial().is_err());
    }

    #[test]
    fn rat_mul_div_cross_cancels_and_handles_signed_boundaries() {
        let f4 = Rat::from_int(4).factorial().unwrap();
        let f9 = Rat::from_int(9).factorial().unwrap();
        let pow_mul = f4.div(Rat::from_int(5)).unwrap().pow_int(24).unwrap();
        let prod = pow_mul.mul(f9).unwrap();
        assert_eq!(prod.den, 5i128.pow(23));

        let pow_div = Rat::from_int(5).div(f4).unwrap().pow_int(24).unwrap();
        let quot = pow_div.div(f9).unwrap();
        assert_eq!(quot.num, 5i128.pow(23));
        assert_eq!(quot.den, prod.num);

        let min_rat = Rat {
            num: i128::MIN,
            den: 1,
        };
        assert_eq!(min_rat.div(min_rat).unwrap(), Rat::from_int(1));
        assert_eq!(
            min_rat.mul(Rat::reduced(1, 2).unwrap()).unwrap(),
            Rat {
                num: -(1i128 << 126),
                den: 1,
            }
        );
        assert!(min_rat.mul(Rat::from_int(-1)).is_err());
        assert_eq!(
            Rat::from_int(6).div(Rat::from_int(-2)).unwrap(),
            Rat::from_int(-3)
        );
        assert_eq!(
            Rat::from_int(-6).div(Rat::from_int(-2)).unwrap(),
            Rat::from_int(3)
        );
        assert_eq!(Rat::from_int(0).div(min_rat).unwrap(), Rat::from_int(0));
        assert!(Rat::from_int(0).div(Rat::from_int(0)).is_err());
    }
}
