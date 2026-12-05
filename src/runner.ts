// Compiles (C++) and runs the generated runner against tests.txt. No vscode import.
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { parseRunnerOutput, parseTests, RunnerResult, sameAnswer, TestCase, trailingOutput } from './testcases';
import { ProblemInfo } from './workspace';

export interface RunConfig {
  cppCompiler: string;
  cppFlags: string[];
  python: string;
  timeoutMs: number;
}

export interface CaseOutcome {
  case: TestCase;
  status: 'pass' | 'fail' | 'ran' | 'missing';
  result?: RunnerResult;
}

export interface RunReport {
  info: ProblemInfo;
  compileError?: string;
  runtimeError?: string;
  timedOut?: boolean;
  parseErrors: string[];
  outcomes: CaseOutcome[];
  trailing: string;
}

interface Proc { code: number | null; stdout: string; stderr: string; timedOut: boolean }

function run(cmd: string, args: string[], cwd: string, input: string | undefined, timeoutMs: number): Promise<Proc> {
  return new Promise((resolve) => {
    let stdout = '', stderr = '', timedOut = false;
    let child;
    try {
      child = spawn(cmd, args, { cwd, shell: false });
    } catch (e) {
      resolve({ code: -1, stdout, stderr: String(e), timedOut });
      return;
    }
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.stdout.on('data', (d) => { if (stdout.length < 2_000_000) stdout += d; });
    child.stderr.on('data', (d) => { if (stderr.length < 200_000) stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: stderr + e.message, timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }); });
    if (input !== undefined) child.stdin.end(input);
  });
}

export function findProblemDir(file: string): string | undefined {
  let dir = path.dirname(file);
  for (let i = 0; i < 4; i++) {
    if (fs.existsSync(path.join(dir, '_lc', 'problem.json'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return undefined;
}

export function loadInfo(dir: string): ProblemInfo & { linesPerTest: number } {
  return JSON.parse(fs.readFileSync(path.join(dir, '_lc', 'problem.json'), 'utf8'));
}

export async function runTests(dir: string, cfg: RunConfig): Promise<RunReport> {
  const info = loadInfo(dir);
  const testsText = fs.existsSync(path.join(dir, 'tests.txt')) ? fs.readFileSync(path.join(dir, 'tests.txt'), 'utf8') : '';
  const { cases, errors } = parseTests(testsText, info.linesPerTest);
  const report: RunReport = { info, parseErrors: errors, outcomes: [], trailing: '' };
  const input = `${cases.length}\n` + cases.map((c) => c.inputs.join('\n')).join('\n') + '\n';

  let proc: Proc;
  if (info.lang === 'cpp') {
    const runner = path.join(dir, '_lc', 'runner.cpp');
    if (!fs.existsSync(runner)) throw new Error('This problem has no local runner (see the notes in README.md).');
    const exe = path.join(dir, '_lc', process.platform === 'win32' ? 'runner.exe' : 'runner');
    const c = await run(cfg.cppCompiler, [...cfg.cppFlags, '-o', exe, runner], dir, undefined, 120_000);
    if (c.code !== 0) {
      report.compileError = (c.stderr || c.stdout).replace(/^.*_lc[\\/]runner\.cpp.*$/gm, (l) => l) || `Compiler exited with code ${c.code}`;
      if (c.code === -1) report.compileError = `Could not start "${cfg.cppCompiler}". Install a C++ compiler or set leetcodeWorkbench.cpp.compiler.\n${c.stderr}`;
      return report;
    }
    proc = await run(exe, [], dir, input, cfg.timeoutMs);
  } else if (info.lang === 'python3') {
    const runner = path.join(dir, '_lc', 'runner.py');
    if (!fs.existsSync(runner)) throw new Error('This problem has no local runner (see the notes in README.md).');
    proc = await run(cfg.python, [runner], dir, input, cfg.timeoutMs);
    if (proc.code === -1 && !proc.stdout) {
      report.runtimeError = `Could not start "${cfg.python}". Install Python 3 or set leetcodeWorkbench.python.command.\n${proc.stderr}`;
      return report;
    }
  } else {
    throw new Error('Local tests run only for C++ and Python 3 problems.');
  }

  const results = parseRunnerOutput(proc.stdout);
  report.timedOut = proc.timedOut;
  if (proc.code !== 0 || proc.timedOut) {
    report.runtimeError = proc.timedOut
      ? `Stopped after ${cfg.timeoutMs / 1000}s (infinite loop, or too slow).`
      : proc.stderr.trim() || `Exited with code ${proc.code}${proc.code === null ? ' (crashed, e.g. segmentation fault)' : ''}`;
  } else if (proc.stderr.trim()) {
    report.trailing = proc.stderr.trim();
  }
  report.trailing = [trailingOutput(proc.stdout), report.trailing].filter(Boolean).join('\n');

  report.outcomes = cases.map((c, i) => {
    const r = results.find((x) => x.index === i);
    if (!r) return { case: c, status: 'missing' };
    if (c.expected === undefined) return { case: c, status: 'ran', result: r };
    return { case: c, status: sameAnswer(r.value, c.expected, info.anyOrder) ? 'pass' : 'fail', result: r };
  });
  return report;
}

export function formatReport(r: RunReport): string {
  const out: string[] = [];
  out.push(`${r.info.id}. ${r.info.title} (${r.info.lang === 'cpp' ? 'C++' : 'Python 3'})`);
  for (const e of r.parseErrors) out.push(`! tests.txt: ${e}`);
  if (r.compileError) {
    out.push('', 'Compile error:', r.compileError.trim());
    return out.join('\n');
  }
  const pass = r.outcomes.filter((o) => o.status === 'pass').length;
  const graded = r.outcomes.filter((o) => o.status === 'pass' || o.status === 'fail').length;
  out.push(`${pass}/${graded} passed${r.info.anyOrder ? ' (answers compared ignoring order)' : ''}`, '');
  r.outcomes.forEach((o, i) => {
    const icon = o.status === 'pass' ? '✔' : o.status === 'fail' ? '✘' : o.status === 'ran' ? '•' : '?';
    const time = o.result ? `  ${o.result.ms.toFixed(2)} ms` : '';
    out.push(`${icon} Case ${i + 1}${time}`);
    out.push(`    input:    ${o.case.inputs.join('  |  ')}`);
    out.push(`    output:   ${o.result ? o.result.value : '(no result: crashed or timed out before this case)'}`);
    if (o.case.expected !== undefined && o.status !== 'pass') out.push(`    expected: ${o.case.expected}`);
    if (o.result?.stdout) out.push(`    stdout:\n      ${o.result.stdout.split('\n').join('\n      ')}`);
  });
  if (r.runtimeError) out.push('', 'Runtime error:', r.runtimeError.trim());
  if (r.trailing) out.push('', 'Other output:', r.trailing);
  return out.join('\n');
}
