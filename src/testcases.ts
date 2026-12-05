// tests.txt format and result comparison. Pure, no vscode import.

export interface TestCase {
  inputs: string[];
  expected?: string;
  /** 1-based line in tests.txt where the case starts. */
  line: number;
}

export const TESTS_HEADER = `# Test cases for this problem. Edit freely and add your own.
# Each case is one line per argument (JSON, the same as LeetCode's "Testcase" tab),
# optionally followed by a line starting with "=>" holding the expected answer.
# Separate cases with a blank line. Lines starting with # are comments.
`;

export function formatTests(cases: { inputs: string[]; expected?: string }[]): string {
  const blocks = cases.map((c) => [...c.inputs, ...(c.expected !== undefined ? [`=> ${c.expected}`] : [])].join('\n'));
  return TESTS_HEADER + '\n' + blocks.join('\n\n') + '\n';
}

export function parseTests(text: string, linesPerCase: number): { cases: TestCase[]; errors: string[] } {
  const cases: TestCase[] = [];
  const errors: string[] = [];
  let cur: TestCase | undefined;
  const flush = () => {
    if (!cur) return;
    if (cur.inputs.length !== linesPerCase) {
      errors.push(`Case at line ${cur.line} has ${cur.inputs.length} input line(s); expected ${linesPerCase}.`);
    } else cases.push(cur);
    cur = undefined;
  };
  text.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.trim();
    if (line.startsWith('#')) return;
    if (!line) return flush();
    if (!cur) cur = { inputs: [], line: idx + 1 };
    if (line.startsWith('=>')) cur.expected = line.slice(2).trim();
    else cur.inputs.push(line);
  });
  flush();
  return { cases, errors };
}

function tryJson(s: string): { ok: true; v: unknown } | { ok: false } {
  try {
    return { ok: true, v: JSON.parse(s) };
  } catch {
    return { ok: false };
  }
}

function sortDeep(v: unknown): unknown {
  if (!Array.isArray(v)) return v;
  const inner = v.map(sortDeep);
  return inner.sort((a, b) => {
    const x = JSON.stringify(a), y = JSON.stringify(b);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    return Number.isInteger(a) && Number.isInteger(b) ? a === b : Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(b));
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  return a === b;
}

/** Compare the runner's JSON output with the expected text from tests.txt. */
export function sameAnswer(actual: string, expected: string, anyOrder: boolean): boolean {
  const a = tryJson(actual), e = tryJson(expected);
  if (a.ok && e.ok) {
    return anyOrder ? deepEqual(sortDeep(a.v), sortDeep(e.v)) : deepEqual(a.v, e.v);
  }
  const strip = (s: string) => s.replace(/\s+/g, '');
  return strip(actual) === strip(expected);
}

export interface RunnerResult {
  index: number;
  ms: number;
  value: string;
  /** Anything the solution printed before this result. */
  stdout: string;
}

/** Split runner stdout into per-test results using the \x1eLCW markers. */
export function parseRunnerOutput(stdout: string): RunnerResult[] {
  const out: RunnerResult[] = [];
  let pending = '';
  for (const line of stdout.split('\n')) {
    const m = line.match(/^\x1eLCW (\d+) ([\d.eE+-]+) (.*)$/);
    if (m) {
      out.push({ index: Number(m[1]), ms: Number(m[2]), value: m[3].trim(), stdout: pending.replace(/\n+$/, '') });
      pending = '';
    } else pending += line + '\n';
  }
  return out;
}

/** Whatever was printed after the last result (e.g. output before a crash). */
export function trailingOutput(stdout: string): string {
  const i = stdout.lastIndexOf('\x1eLCW ');
  const rest = i < 0 ? stdout : stdout.slice(stdout.indexOf('\n', i) + 1);
  return rest.trim();
}
