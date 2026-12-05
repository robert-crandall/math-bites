//! Make 1 (family game): combine every starting number (1..=10) once into an expression equal to 1.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::puzzles::expr::Rat;
use crate::puzzles::{Difficulty, PlayAction, PlayError, PlayOutcome, ProgressStatus, VerifyError};

pub const MIN_NUMBER: u8 = 1;
pub const MAX_NUMBER: u8 = 10;
pub const MAX_EXPR_BYTES: usize = 128;
pub const MAX_TOKENS: usize = 40;
pub const MAX_PAREN_DEPTH: usize = 16;

pub fn expected_number_count(difficulty: Difficulty) -> usize {
    match difficulty {
        Difficulty::Easy | Difficulty::Medium => 4,
        Difficulty::Hard => 5,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Make1Puzzle {
    /// Starting integers (`1..=10`): 4 numbers for `easy`/`medium`, 5 numbers for `hard`.
    pub numbers: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Make1Solution {
    /// Canonical ASCII expression using every starting number once to equal `1`.
    pub expression: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Make1State {
    /// Atomic expression tokens entered so far (numbers from `puzzle.numbers`, `+`, `-`, `*`, `/`, `^`, `sqrt`, `!`, `(`, `)`).
    #[serde(default)]
    pub tokens: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Tok {
    Num(u8),
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    Sqrt,
    Bang,
    LParen,
    RParen,
}

fn parse_number_token(s: &str) -> Result<u8, String> {
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return Err(format!("invalid number token '{s}'"));
    }
    if s.len() > 1 && s.starts_with('0') {
        return Err(format!("leading zeros are not allowed in '{s}'"));
    }
    let val = s
        .parse::<u8>()
        .map_err(|_| format!("number '{s}' is out of range ({MIN_NUMBER}..={MAX_NUMBER})"))?;
    if !(MIN_NUMBER..=MAX_NUMBER).contains(&val) {
        return Err(format!(
            "number {val} is out of range ({MIN_NUMBER}..={MAX_NUMBER})"
        ));
    }
    Ok(val)
}

fn parse_single_token(raw: &str) -> Result<Tok, String> {
    match raw {
        "+" => Ok(Tok::Plus),
        "-" => Ok(Tok::Minus),
        "*" => Ok(Tok::Star),
        "/" => Ok(Tok::Slash),
        "^" => Ok(Tok::Caret),
        "sqrt" => Ok(Tok::Sqrt),
        "!" => Ok(Tok::Bang),
        "(" => Ok(Tok::LParen),
        ")" => Ok(Tok::RParen),
        _ => parse_number_token(raw).map(Tok::Num),
    }
}

/// Lex an expression string into canonical ASCII atomic tokens.
/// Accepts both ASCII `sqrt` and Unicode `√` in input, normalizing `√` to `"sqrt"`.
pub fn lex_expression(input: &str) -> Result<Vec<String>, String> {
    if input.trim().is_empty() {
        return Err("expression cannot be empty".to_string());
    }
    if input.len() > MAX_EXPR_BYTES {
        return Err(format!(
            "expression exceeds maximum length ({MAX_EXPR_BYTES} bytes)"
        ));
    }

    let mut tokens = Vec::new();
    let mut chars = input.chars().peekable();

    while let Some(&ch) = chars.peek() {
        if ch.is_whitespace() {
            chars.next();
            continue;
        }
        if ch.is_ascii_digit() {
            let mut buf = String::new();
            while let Some(&d) = chars.peek() {
                if d.is_ascii_digit() {
                    buf.push(d);
                    chars.next();
                } else {
                    break;
                }
            }
            let n = parse_number_token(&buf)?;
            tokens.push(n.to_string());
            continue;
        }
        if ch == '√' {
            chars.next();
            tokens.push("sqrt".to_string());
            continue;
        }
        if ch.is_ascii_alphabetic() {
            let mut word = String::new();
            while let Some(&c) = chars.peek() {
                if c.is_ascii_alphabetic() {
                    word.push(c);
                    chars.next();
                } else {
                    break;
                }
            }
            if word == "sqrt" {
                tokens.push(word);
                continue;
            }
            return Err(format!(
                "unknown identifier '{word}' (only 'sqrt' is allowed)"
            ));
        }
        if matches!(ch, '+' | '-' | '*' | '/' | '^' | '!' | '(' | ')') {
            chars.next();
            tokens.push(ch.to_string());
            continue;
        }
        return Err(format!(
            "unsupported character '{ch}' (use 1-10, +, -, *, /, ^, sqrt, !, (, ))"
        ));
    }

    if tokens.is_empty() {
        return Err("expression cannot be empty".to_string());
    }
    if tokens.len() > MAX_TOKENS {
        return Err(format!(
            "expression exceeds maximum token count ({MAX_TOKENS})"
        ));
    }
    Ok(tokens)
}

fn check_number_usage(
    puzzle: &Make1Puzzle,
    tokens: &[Tok],
    require_all: bool,
) -> Result<(), String> {
    let mut available: BTreeMap<u8, usize> = BTreeMap::new();
    for &n in &puzzle.numbers {
        *available.entry(n).or_insert(0) += 1;
    }

    let mut used: BTreeMap<u8, usize> = BTreeMap::new();
    for &tok in tokens {
        if let Tok::Num(n) = tok {
            let limit = available.get(&n).copied().unwrap_or(0);
            if limit == 0 {
                return Err(format!("number {n} is not in this puzzle"));
            }
            let count = used.entry(n).or_insert(0);
            *count += 1;
            if *count > limit {
                return Err(format!("number {n} used more than {limit} time(s)"));
            }
        }
    }

    if require_all {
        let mut missing = Vec::new();
        for (&n, &limit) in &available {
            let count = used.get(&n).copied().unwrap_or(0);
            for _ in count..limit {
                missing.push(n.to_string());
            }
        }
        if !missing.is_empty() {
            return Err(format!(
                "use every number once (missing: {})",
                missing.join(", ")
            ));
        }
    }

    Ok(())
}

struct Parser<'a> {
    tokens: &'a [Tok],
    pos: usize,
    depth: usize,
}

impl<'a> Parser<'a> {
    fn peek(&self) -> Option<Tok> {
        self.tokens.get(self.pos).copied()
    }

    fn next(&mut self) -> Option<Tok> {
        let tok = self.peek()?;
        self.pos += 1;
        Some(tok)
    }

    // expr := term (('+' | '-') term)*
    fn parse_expr(&mut self) -> Result<Rat, String> {
        let mut acc = self.parse_term()?;
        while let Some(op @ (Tok::Plus | Tok::Minus)) = self.peek() {
            self.next();
            let rhs = self.parse_term()?;
            acc = match op {
                Tok::Plus => acc.add(rhs)?,
                Tok::Minus => acc.sub(rhs)?,
                _ => unreachable!(),
            };
        }
        Ok(acc)
    }

    // term := power (('*' | '/') power)*
    fn parse_term(&mut self) -> Result<Rat, String> {
        let mut acc = self.parse_power()?;
        while let Some(op @ (Tok::Star | Tok::Slash)) = self.peek() {
            self.next();
            let rhs = self.parse_power()?;
            acc = match op {
                Tok::Star => acc.mul(rhs)?,
                Tok::Slash => acc.div(rhs)?,
                _ => unreachable!(),
            };
        }
        Ok(acc)
    }

    // power := unary ('^' power)?   (right-associative)
    fn parse_power(&mut self) -> Result<Rat, String> {
        let base = self.parse_unary()?;
        if self.peek() == Some(Tok::Caret) {
            self.next();
            let exp_rat = self.parse_power()?;
            if exp_rat.den != 1 {
                return Err("exponents must be whole integers".to_string());
            }
            let exp_i32 = i32::try_from(exp_rat.num)
                .map_err(|_| "exponent magnitude exceeds limit (32)".to_string())?;
            return base.pow_int(exp_i32);
        }
        Ok(base)
    }

    // unary := 'sqrt' unary | postfix
    fn parse_unary(&mut self) -> Result<Rat, String> {
        if self.peek() == Some(Tok::Sqrt) {
            self.next();
            let val = self.parse_unary()?;
            return val.sqrt_exact();
        }
        self.parse_postfix()
    }

    // postfix := primary '!'*
    fn parse_postfix(&mut self) -> Result<Rat, String> {
        let mut val = self.parse_primary()?;
        while self.peek() == Some(Tok::Bang) {
            self.next();
            val = val.factorial()?;
        }
        Ok(val)
    }

    // primary := NUMBER | '(' expr ')'
    fn parse_primary(&mut self) -> Result<Rat, String> {
        match self.next() {
            Some(Tok::Num(n)) => Ok(Rat::from_int(i64::from(n))),
            Some(Tok::LParen) => {
                self.depth += 1;
                if self.depth > MAX_PAREN_DEPTH {
                    return Err(format!(
                        "parentheses nesting exceeds limit ({MAX_PAREN_DEPTH})"
                    ));
                }
                let val = self.parse_expr()?;
                if self.next() != Some(Tok::RParen) {
                    return Err("unclosed '(' - missing matching ')'".to_string());
                }
                self.depth -= 1;
                Ok(val)
            }
            Some(Tok::Minus) => {
                Err("unary minus is not allowed; use binary subtraction".to_string())
            }
            Some(Tok::RParen) => Err("unexpected ')'".to_string()),
            Some(_) => Err("expected a number, '(', or '√'".to_string()),
            None => Err("incomplete expression".to_string()),
        }
    }
}

pub(crate) fn evaluate_tokens(puzzle: &Make1Puzzle, raw_tokens: &[String]) -> Result<Rat, String> {
    if raw_tokens.is_empty() {
        return Err("expression cannot be empty".to_string());
    }
    if raw_tokens.len() > MAX_TOKENS {
        return Err(format!(
            "expression exceeds maximum token count ({MAX_TOKENS})"
        ));
    }
    let tokens: Vec<Tok> = raw_tokens
        .iter()
        .map(|s| parse_single_token(s))
        .collect::<Result<_, _>>()?;
    check_number_usage(puzzle, &tokens, true)?;

    let mut parser = Parser {
        tokens: &tokens,
        pos: 0,
        depth: 0,
    };
    let val = parser.parse_expr()?;
    if parser.pos != tokens.len() {
        return Err("unexpected trailing token (operators must be explicit)".to_string());
    }
    Ok(val)
}

pub fn verify(
    puzzle: &Make1Puzzle,
    solution: &Make1Solution,
    difficulty: Difficulty,
) -> Vec<VerifyError> {
    let mut errors = Vec::new();
    let expected_len = expected_number_count(difficulty);

    if puzzle.numbers.len() != expected_len {
        errors.push(VerifyError::new(
            "/puzzleData/numbers",
            "invalid_numbers_count",
            format!(
                "Make 1 ({}) requires exactly {expected_len} numbers, got {}",
                difficulty.as_str(),
                puzzle.numbers.len()
            ),
        ));
    }

    for (idx, &n) in puzzle.numbers.iter().enumerate() {
        if !(MIN_NUMBER..=MAX_NUMBER).contains(&n) {
            errors.push(VerifyError::new(
                format!("/puzzleData/numbers/{idx}"),
                "number_out_of_range",
                format!("starting number must be in {MIN_NUMBER}..={MAX_NUMBER}, got {n}"),
            ));
        }
    }

    if !solution.expression.is_ascii() {
        errors.push(VerifyError::new(
            "/solutionData/expression",
            "non_ascii_expression",
            "solutionData.expression must use canonical ASCII (use 'sqrt' instead of '√', '*' instead of '×', '/' instead of '÷', '-' instead of '−')".to_string(),
        ));
    }

    if !errors.is_empty() {
        return errors;
    }

    let tokens = match lex_expression(&solution.expression) {
        Ok(t) => t,
        Err(msg) => {
            errors.push(VerifyError::new(
                "/solutionData/expression",
                "invalid_expression",
                msg,
            ));
            return errors;
        }
    };

    match evaluate_tokens(puzzle, &tokens) {
        Ok(val) => {
            if val != Rat::from_int(1) {
                errors.push(VerifyError::new(
                    "/solutionData/expression",
                    "target_not_one",
                    format!(
                        "expression '{}' evaluates to {}, expected 1",
                        solution.expression,
                        val.format_display()
                    ),
                ));
            }
        }
        Err(msg) => {
            errors.push(VerifyError::new(
                "/solutionData/expression",
                "invalid_expression",
                msg,
            ));
        }
    }

    errors
}

pub fn initial_state(_puzzle: &Make1Puzzle) -> Make1State {
    Make1State::default()
}

fn validate_draft_tokens(puzzle: &Make1Puzzle, raw_tokens: &[String]) -> Result<(), String> {
    if raw_tokens.len() > MAX_TOKENS {
        return Err(format!(
            "expression exceeds maximum token count ({MAX_TOKENS})"
        ));
    }
    let tokens: Vec<Tok> = raw_tokens
        .iter()
        .map(|s| parse_single_token(s))
        .collect::<Result<_, _>>()?;
    check_number_usage(puzzle, &tokens, false)
}

fn witness_operator_clue(solution: &Make1Solution) -> String {
    let Ok(tokens) = lex_expression(&solution.expression) else {
        return "Combine every number once to reach 1.".to_string();
    };
    let mut ops: Vec<&'static str> = Vec::new();
    let mut push_unique = |sym: &'static str| {
        if !ops.contains(&sym) {
            ops.push(sym);
        }
    };
    for tok in &tokens {
        match tok.as_str() {
            "+" => push_unique("+"),
            "-" => push_unique("−"),
            "*" => push_unique("×"),
            "/" => push_unique("÷"),
            "^" => push_unique("^"),
            "sqrt" => push_unique("√"),
            "!" => push_unique("!"),
            "(" | ")" => push_unique("( )"),
            _ => {}
        }
    }
    if ops.is_empty() {
        "Combine every number once to reach 1.".to_string()
    } else {
        format!("One solution uses: {}", ops.join("  "))
    }
}

pub fn apply_action(
    puzzle: &Make1Puzzle,
    solution: &Make1Solution,
    state: Make1State,
    action: PlayAction,
) -> Result<(Make1State, PlayOutcome), PlayError> {
    match action {
        PlayAction::SaveState { state_data } => {
            let next: Make1State = serde_json::from_value(state_data)
                .map_err(|e| PlayError::BadRequest(format!("invalid make_1 state: {e}")))?;
            validate_draft_tokens(puzzle, &next.tokens).map_err(PlayError::BadRequest)?;
            let solved =
                matches!(evaluate_tokens(puzzle, &next.tokens), Ok(v) if v == Rat::from_int(1));
            let status = if solved {
                ProgressStatus::Solved
            } else {
                ProgressStatus::InProgress
            };
            Ok((next, PlayOutcome::simple(status)))
        }
        PlayAction::Check => {
            let mut out = PlayOutcome::simple(ProgressStatus::InProgress);
            out.checks_delta = 1;
            out.wrong_cells = None;
            if state.tokens.is_empty() {
                out.hint_message =
                    Some("Build an expression using every number once to equal 1.".to_string());
                return Ok((state, out));
            }
            match evaluate_tokens(puzzle, &state.tokens) {
                Ok(val) if val == Rat::from_int(1) => {
                    out.status = ProgressStatus::Solved;
                    out.hint_message = Some("Equals 1!".to_string());
                }
                Ok(val) => {
                    out.hint_message = Some(format!(
                        "Evaluates to {} (target is 1)",
                        val.format_display()
                    ));
                }
                Err(msg) => {
                    out.hint_message = Some(msg);
                }
            }
            Ok((state, out))
        }
        PlayAction::Hint => {
            let mut out = PlayOutcome::simple(ProgressStatus::InProgress);
            out.hints_delta = 1;
            out.hint_message = Some(witness_operator_clue(solution));
            Ok((state, out))
        }
        PlayAction::Reset => {
            let prev = serde_json::to_value(&state)
                .map_err(|e| PlayError::BadRequest(format!("failed to snapshot state: {e}")))?;
            let mut out = PlayOutcome::simple(ProgressStatus::InProgress);
            out.previous_state_data = Some(prev);
            Ok((initial_state(puzzle), out))
        }
        PlayAction::GiveUp => Ok((state, PlayOutcome::simple(ProgressStatus::GivenUp))),
        PlayAction::SubmitGuess { .. } | PlayAction::SelectLine { .. } => Err(
            PlayError::BadRequest("unsupported action for make_1".to_string()),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn verifies_issue_example_and_difficulty_counts() {
        let p = Make1Puzzle {
            numbers: vec![4, 6, 8, 10],
        };
        let s = Make1Solution {
            expression: "(10 - 8) / (6 - 4)".to_string(),
        };
        assert!(verify(&p, &s, Difficulty::Easy).is_empty());
        assert!(verify(&p, &s, Difficulty::Medium).is_empty());
        // Hard requires 5 numbers.
        assert!(!verify(&p, &s, Difficulty::Hard).is_empty());

        let hard_p = Make1Puzzle {
            numbers: vec![2, 3, 4, 6, 9],
        };
        let hard_s = Make1Solution {
            expression: "(sqrt(9) + 3) / 6 + 4 - 2 - 2".to_string(),
        };
        // Rejects using 2 twice!
        assert!(!verify(&hard_p, &hard_s, Difficulty::Hard).is_empty());

        let hard_ok = Make1Solution {
            expression: "(sqrt(9) + 3) / 6 + 4 - 4".to_string(),
        };
        assert!(!verify(&hard_p, &hard_ok, Difficulty::Hard).is_empty());

        // Valid 5-number hard puzzle: (sqrt(9) + 3) / 6 * (4 / 2) - 1 -> wait no 1:
        // (sqrt(9) + 3) / 6 + (4 - 2) - 2 -> no.
        // 3! - 6 + 4 - sqrt(9) - 2 + ... let's do: (9 - 6) - (4 - 2) -> uses 4 numbers = 1;
        // with 2, 3, 4, 6, 9: (sqrt(9) - 2) ^ (6 + 4 - 3) = 1^7 = 1!
        let hard_valid = Make1Solution {
            expression: "(sqrt(9) - 2) ^ (6 + 4 - 3)".to_string(),
        };
        assert!(verify(&hard_p, &hard_valid, Difficulty::Hard).is_empty());
    }

    #[test]
    fn operator_precedence_and_edge_cases() {
        // Right-associative ^: 2 ^ 3 ^ 2 = 2^9 = 512; (2^3)^2 = 64.
        let p = Make1Puzzle {
            numbers: vec![2, 2, 3, 8],
        };
        // 2^3^2 = 512, 8^3 = 512 -> with [2, 2, 3, 8]: 2^3 / 8 = 1, need extra 2: (2^3 / 8)^2 = 1.
        assert_eq!(
            evaluate_tokens(&p, &lex_expression("(2 ^ 3 / 8) ^ 2").unwrap()).unwrap(),
            Rat::from_int(1)
        );
        // Verify right-associativity directly: 2^3^2 / 8 = 512/8 = 64 (not 64/8 = 8).
        assert_eq!(
            evaluate_tokens(&p, &lex_expression("2 ^ 3 ^ 2 / 8").unwrap()).unwrap(),
            Rat::from_int(64)
        );

        // (√9)! = 6, whereas √9! = √(9!) which is irrational and rejected.
        let p_sqrt = Make1Puzzle {
            numbers: vec![1, 5, 6, 9],
        };
        assert_eq!(
            evaluate_tokens(&p_sqrt, &lex_expression("(√9)! / 6 + 1 - 5").unwrap()).unwrap(),
            Rat::from_int(-3)
        );
        assert!(evaluate_tokens(&p_sqrt, &lex_expression("√9! / 6 + 1 - 5").unwrap()).is_err());

        // Exact rational sqrt: sqrt(9 / 4) = 3/2, (3/2) * 2 - 2 = 1.
        let p_rat = Make1Puzzle {
            numbers: vec![2, 2, 4, 9],
        };
        assert_eq!(
            evaluate_tokens(&p_rat, &lex_expression("sqrt(9 / 4) * 2 - 2").unwrap()).unwrap(),
            Rat::from_int(1)
        );

        // Negative integer exponent via binary subtraction: 2^(1 - 2) = 1/2, (1/2) * 2 = 1.
        let p_neg_exp = Make1Puzzle {
            numbers: vec![1, 2, 2, 2],
        };
        assert_eq!(
            evaluate_tokens(&p_neg_exp, &lex_expression("2 ^ (1 - 2) * 2").unwrap()).unwrap(),
            Rat::from_int(1)
        );

        // 0^0 rejected; nested factorial ((9!)!) rejected; unary minus rejected; implicit mult rejected; adjacency rejected.
        let p_zero = Make1Puzzle {
            numbers: vec![1, 1, 2, 2],
        };
        assert!(evaluate_tokens(&p_zero, &lex_expression("(1 - 1) ^ (2 - 2)").unwrap()).is_err());
        assert!(evaluate_tokens(&p_zero, &lex_expression("-1 + 2 + 1 - 2").unwrap()).is_err());
        assert!(evaluate_tokens(&p_zero, &lex_expression("1(2) + 1 - 2").unwrap()).is_err());
        assert!(evaluate_tokens(&p_zero, &lex_expression("1 1 - 2 - 2").unwrap()).is_err());

        let p_fac = Make1Puzzle {
            numbers: vec![1, 2, 3, 9],
        };
        assert!(evaluate_tokens(&p_fac, &lex_expression("9!! + 1 + 2 - 3").unwrap()).is_err());

        // Intermediate values exceeding signed 128-bit range fail with an explicit limit error.
        let p_overflow = Make1Puzzle {
            numbers: vec![10, 10, 10, 10],
        };
        let overflow_err =
            evaluate_tokens(&p_overflow, &lex_expression("10! ^ 10 / 10! ^ 10").unwrap())
                .unwrap_err();
        assert!(
            overflow_err.contains("128-bit"),
            "unexpected error: {overflow_err}"
        );

        // Non-ASCII in solutionData.expression is rejected by verify.
        let non_ascii = Make1Solution {
            expression: "(√9 - 2) * (6 - 5)".to_string(),
        };
        let p_ascii = Make1Puzzle {
            numbers: vec![2, 5, 6, 9],
        };
        assert!(!verify(&p_ascii, &non_ascii, Difficulty::Easy).is_empty());
    }

    #[test]
    fn play_saves_draft_checks_diagnostic_and_solves_with_alternate_expression() {
        let p = Make1Puzzle {
            numbers: vec![4, 6, 8, 10],
        };
        let s = Make1Solution {
            expression: "(10 - 8) / (6 - 4)".to_string(),
        };

        // Partial draft saves cleanly as InProgress.
        let (st, out) = apply_action(
            &p,
            &s,
            initial_state(&p),
            PlayAction::SaveState {
                state_data: json!({ "tokens": ["(", "10", "-", "8"] }),
            },
        )
        .unwrap();
        assert_eq!(out.status, ProgressStatus::InProgress);

        // Check returns diagnostic without wrong_cells.
        let (_, check_out) = apply_action(&p, &s, st, PlayAction::Check).unwrap();
        assert_eq!(check_out.checks_delta, 1);
        assert!(check_out.wrong_cells.is_none());
        assert!(
            check_out
                .hint_message
                .as_deref()
                .unwrap()
                .contains("missing")
        );

        // Alternate valid expression solves: (8 - 6) / (10 - 8)? No, (10 - 6) - (8 - 4) = 0, (10 + 4) - (8 + 6) = 0, (10 - 6) / (8 - 4) = 1!
        let (_, win_out) = apply_action(
            &p,
            &s,
            initial_state(&p),
            PlayAction::SaveState {
                state_data: json!({ "tokens": ["(", "10", "-", "6", ")", "/", "(", "8", "-", "4", ")"] }),
            },
        )
        .unwrap();
        assert_eq!(win_out.status, ProgressStatus::Solved);

        // Exceeding multiplicity on draft save is rejected.
        assert!(
            apply_action(
                &p,
                &s,
                initial_state(&p),
                PlayAction::SaveState {
                    state_data: json!({ "tokens": ["4", "+", "4"] }),
                },
            )
            .is_err()
        );
    }
}
