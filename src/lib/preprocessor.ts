export interface LineSpan {
  /** Inclusive 0-based line. */
  start: number;
  /** Inclusive 0-based line. */
  end: number;
}

/**
 * Lines skipped by `#if` / `#elif` / `#else` / `#endif` for a set of defined symbols.
 * Directive lines stay visible so the branches can still be read.
 * An expression that does not parse is treated as active, so unknown syntax is not hidden.
 */
export function inactiveLineSpans(source: string, symbols: ReadonlySet<string>): LineSpan[] {
  const lines = source.split(/\r?\n/);
  const stack: Frame[] = [];
  const inactive: number[] = [];

  const currentActive = (): boolean => stack.length === 0 || stack[stack.length - 1].active;

  for (let lineNo = 0; lineNo < lines.length; lineNo++) {
    const match = /^[ \t]*#(if|elif|else|endif)\b(.*)$/.exec(lines[lineNo]);
    if (!match) {
      if (!currentActive()) {
        inactive.push(lineNo);
      }
      continue;
    }

    const kind = match[1];
    const expression = stripComment(match[2]).trim();

    if (kind === "if") {
      const parentActive = currentActive();
      const condition = parentActive ? evaluateOrActive(expression, symbols) : false;
      const active = parentActive && condition;
      stack.push({ parentActive, branchTaken: active, active });
      continue;
    }

    const frame = stack[stack.length - 1];
    if (!frame) {
      continue;
    }

    if (kind === "elif") {
      const canTake = frame.parentActive && !frame.branchTaken;
      const condition = canTake ? evaluateOrActive(expression, symbols) : false;
      frame.active = canTake && condition;
      if (frame.active) {
        frame.branchTaken = true;
      }
      continue;
    }

    if (kind === "else") {
      frame.active = frame.parentActive && !frame.branchTaken;
      frame.branchTaken = true;
      continue;
    }

    stack.pop();
  }

  return mergeLines(inactive);
}

/** `undefined` when the expression is not a C# preprocessor expression. */
export function evaluatePreprocessor(expression: string, symbols: ReadonlySet<string>): boolean | undefined {
  const parser = new Parser(expression, symbols);
  const value = parser.parseOr();
  if (value === undefined) {
    return undefined;
  }
  parser.skip();
  return parser.eof() ? value : undefined;
}

interface Frame {
  parentActive: boolean;
  branchTaken: boolean;
  active: boolean;
}

function evaluateOrActive(expression: string, symbols: ReadonlySet<string>): boolean {
  if (!expression) {
    return true;
  }
  const value = evaluatePreprocessor(expression, symbols);
  return value === undefined ? true : value;
}

function stripComment(expression: string): string {
  const comment = expression.indexOf("//");
  return comment === -1 ? expression : expression.slice(0, comment);
}

function mergeLines(lines: readonly number[]): LineSpan[] {
  const spans: LineSpan[] = [];
  for (const line of lines) {
    const last = spans[spans.length - 1];
    if (last && last.end === line - 1) {
      last.end = line;
    } else {
      spans.push({ start: line, end: line });
    }
  }
  return spans;
}

class Parser {
  private index = 0;

  constructor(
    private readonly source: string,
    private readonly symbols: ReadonlySet<string>,
  ) {}

  eof(): boolean {
    return this.index >= this.source.length;
  }

  skip(): void {
    while (this.index < this.source.length) {
      const char = this.source[this.index];
      if (char !== " " && char !== "\t") {
        break;
      }
      this.index++;
    }
  }

  parseOr(): boolean | undefined {
    let left = this.parseAnd();
    if (left === undefined) {
      return undefined;
    }
    for (;;) {
      this.skip();
      if (!this.consume("||")) {
        break;
      }
      const right = this.parseAnd();
      if (right === undefined) {
        return undefined;
      }
      left = left || right;
    }
    return left;
  }

  parseAnd(): boolean | undefined {
    let left = this.parseEq();
    if (left === undefined) {
      return undefined;
    }
    for (;;) {
      this.skip();
      if (!this.consume("&&")) {
        break;
      }
      const right = this.parseEq();
      if (right === undefined) {
        return undefined;
      }
      left = left && right;
    }
    return left;
  }

  parseEq(): boolean | undefined {
    let left = this.parseUnary();
    if (left === undefined) {
      return undefined;
    }
    for (;;) {
      this.skip();
      let op: "==" | "!=" | undefined;
      if (this.consume("==")) {
        op = "==";
      } else if (this.consume("!=")) {
        op = "!=";
      } else {
        break;
      }
      const right = this.parseUnary();
      if (right === undefined) {
        return undefined;
      }
      left = op === "==" ? left === right : left !== right;
    }
    return left;
  }

  parseUnary(): boolean | undefined {
    this.skip();
    if (this.startsWith("!") && !this.startsWith("!=")) {
      this.index++;
      const inner = this.parseUnary();
      return inner === undefined ? undefined : !inner;
    }
    return this.parsePrimary();
  }

  parsePrimary(): boolean | undefined {
    this.skip();
    if (this.consume("(")) {
      const inner = this.parseOr();
      if (inner === undefined) {
        return undefined;
      }
      this.skip();
      return this.consume(")") ? inner : undefined;
    }
    if (this.consumeWord("true")) {
      return true;
    }
    if (this.consumeWord("false")) {
      return false;
    }
    const ident = this.readIdent();
    if (!ident) {
      return undefined;
    }
    return this.symbols.has(ident);
  }

  private consume(token: string): boolean {
    if (!this.startsWith(token)) {
      return false;
    }
    this.index += token.length;
    return true;
  }

  private consumeWord(word: string): boolean {
    if (!this.startsWith(word)) {
      return false;
    }
    const after = this.source[this.index + word.length];
    if (after !== undefined && /[A-Za-z0-9_]/.test(after)) {
      return false;
    }
    this.index += word.length;
    return true;
  }

  private readIdent(): string | undefined {
    const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(this.source.slice(this.index));
    if (!match) {
      return undefined;
    }
    this.index += match[0].length;
    return match[0];
  }

  private startsWith(token: string): boolean {
    return this.source.startsWith(token, this.index);
  }
}
