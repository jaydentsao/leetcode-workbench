// A tiny algebra for Big-O terms of a single size variable n:
//   n!^fact · exp^n · n^p · (log n)^l
// Addition of costs is max (dominant term); sequential code adds, nested code multiplies.

export interface Cost {
  fact: number;
  exp: number; // base of the exponential term; 1 means none
  n: number;
  log: number;
}

export const O1: Cost = { fact: 0, exp: 1, n: 0, log: 0 };
export const ON: Cost = { fact: 0, exp: 1, n: 1, log: 0 };
export const OLOG: Cost = { fact: 0, exp: 1, n: 0, log: 1 };
export const OSQRT: Cost = { fact: 0, exp: 1, n: 0.5, log: 0 };
export const ONLOGN: Cost = { fact: 0, exp: 1, n: 1, log: 1 };
export const poly = (n: number, log = 0): Cost => ({ fact: 0, exp: 1, n, log });
export const expo = (base: number): Cost => ({ fact: 0, exp: base, n: 0, log: 0 });
export const FACT: Cost = { fact: 1, exp: 1, n: 0, log: 0 };

export function mul(a: Cost, b: Cost): Cost {
  return { fact: a.fact + b.fact, exp: a.exp * b.exp, n: a.n + b.n, log: a.log + b.log };
}

export function cmp(a: Cost, b: Cost): number {
  return a.fact - b.fact || a.exp - b.exp || a.n - b.n || a.log - b.log;
}

export function max(...cs: Cost[]): Cost {
  return cs.reduce((m, c) => (cmp(c, m) > 0 ? c : m), O1);
}

export function isConst(c: Cost): boolean {
  return cmp(c, O1) === 0;
}

const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
const sup = (k: number) => String(k).split('').map((c) => SUP[c] ?? c).join('');

function polyPart(p: number): string {
  if (p === 0) return '';
  if (p === 0.5) return '√n';
  if (p === 1) return 'n';
  if (Number.isInteger(p)) return 'n' + sup(p);
  if (Number.isInteger(p - 0.5)) return (p - 0.5 === 1 ? 'n' : 'n' + sup(p - 0.5)) + '√n';
  return `n^${p}`;
}

export function format(c: Cost): string {
  const parts: string[] = [];
  const pp = polyPart(c.n);
  const lp = c.log === 0 ? '' : c.log === 1 ? 'log n' : `log${sup(c.log)} n`;
  const polyLog = [pp, lp].filter(Boolean).join(' ');
  if (c.exp > 1) parts.push(`${c.exp}ⁿ`);
  if (polyLog) parts.push(polyLog);
  if (c.fact) parts.push(c.fact === 1 ? 'n!' : `(n!)${sup(c.fact)}`);
  if (!parts.length) return 'O(1)';
  return `O(${parts.join(' · ')})`;
}
