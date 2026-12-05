// Builds the files for a problem folder. Pure: returns a map of relative path -> contents.
import { extractExampleOutputs, htmlToMarkdown } from './html';
import { Question } from './leetcode';
import { cppRunner, cppSolutionHeader, CPP_PRELUDE } from './harness/cpp';
import { linesPerTest, parseMeta, ProblemMeta, unsupportedTypes } from './harness/meta';
import { PY_PRELUDE, PY_RUNNER, pySolutionHeader } from './harness/python';
import { formatTests } from './testcases';

export const LANGS: Record<string, { label: string; ext: string; comment: string; runnable: boolean }> = {
  cpp: { label: 'C++', ext: 'cpp', comment: '//', runnable: true },
  python3: { label: 'Python 3', ext: 'py', comment: '#', runnable: true },
  java: { label: 'Java', ext: 'java', comment: '//', runnable: false },
  javascript: { label: 'JavaScript', ext: 'js', comment: '//', runnable: false },
  typescript: { label: 'TypeScript', ext: 'ts', comment: '//', runnable: false },
  golang: { label: 'Go', ext: 'go', comment: '//', runnable: false },
  rust: { label: 'Rust', ext: 'rs', comment: '//', runnable: false },
  c: { label: 'C', ext: 'c', comment: '//', runnable: false },
  csharp: { label: 'C#', ext: 'cs', comment: '//', runnable: false },
  kotlin: { label: 'Kotlin', ext: 'kt', comment: '//', runnable: false },
  swift: { label: 'Swift', ext: 'swift', comment: '//', runnable: false },
  python: { label: 'Python 2', ext: 'py', comment: '#', runnable: false },
};

export interface ProblemInfo {
  id: string;
  slug: string;
  title: string;
  difficulty: string;
  url: string;
  lang: string;
  anyOrder: boolean;
  meta: ProblemMeta | null;
}

export interface BuiltProblem {
  folderName: string;
  files: Record<string, string>;
  solutionFile: string;
  info: ProblemInfo;
  warnings: string[];
}

export function folderNameFor(q: Question): string {
  return `${q.questionFrontendId.padStart(4, '0')}-${q.titleSlug}`;
}

export function buildProblem(q: Question, lang: string, site: string): BuiltProblem {
  const warnings: string[] = [];
  const url = `${site.replace(/\/+$/, '')}/problems/${q.titleSlug}/`;
  const title = `${q.questionFrontendId}. ${q.title} (${q.difficulty})`;
  const snippet = q.codeSnippets?.find((s) => s.langSlug === lang);
  if (!snippet) throw new Error(`LeetCode has no ${LANGS[lang]?.label ?? lang} starter code for this problem.`);
  const langInfo = LANGS[lang] ?? { label: lang, ext: 'txt', comment: '//', runnable: false };
  const meta = parseMeta(q.metaData) ?? null;
  const content = q.content ?? '';
  const anyOrder = /\bin any order\b/i.test(content);

  const files: Record<string, string> = {};

  // Description
  const tags = (q.topicTags ?? []).map((t) => t.name).join(', ');
  files['README.md'] =
    `# ${q.questionFrontendId}. ${q.title}\n\n` +
    `**Difficulty:** ${q.difficulty}` +
    (tags ? ` · **Topics:** ${tags}` : '') +
    ` · [Open on LeetCode](${url})\n\n---\n\n` +
    htmlToMarkdown(content);

  // Tests
  const examples = q.exampleTestcaseList ?? [];
  const outputs = extractExampleOutputs(content, examples.length);
  if (examples.length && !outputs) warnings.push('Could not read the expected outputs from the statement; tests.txt has inputs only.');
  files['tests.txt'] = formatTests(
    examples.map((ex, i) => ({ inputs: ex.split('\n').map((l) => l.trim()), expected: outputs?.[i] })),
  );

  // Solution + runner
  const solutionFile = `solution.${langInfo.ext}`;
  const runnable = langInfo.runnable && !!meta;
  const unsupported = meta ? unsupportedTypes(meta) : [];
  if (lang === 'cpp') {
    files[solutionFile] = cppSolutionHeader(title, url) + snippet.code + '\n';
    files['_lc/leetcode.h'] = CPP_PRELUDE;
  } else if (lang === 'python3') {
    files[solutionFile] = pySolutionHeader(title, url) + fillPythonBodies(snippet.code) + '\n';
    files['_lc/__init__.py'] = '';
    files['_lc/prelude.py'] = PY_PRELUDE;
  } else {
    files[solutionFile] = `${langInfo.comment} ${title}\n${langInfo.comment} ${url}\n\n${snippet.code}\n`;
  }

  if (!langInfo.runnable) {
    warnings.push(`Local test running is only available for C++ and Python 3; ${langInfo.label} gets the description and starter code.`);
  } else if (!meta) {
    warnings.push('This problem has no signature data, so local test running is not available.');
  } else if (unsupported.length) {
    warnings.push(`Local tests are not available: the runner cannot build these types from text yet: ${unsupported.join(', ')}.`);
  } else if (lang === 'cpp') {
    files['_lc/runner.cpp'] = cppRunner(meta);
  } else if (lang === 'python3') {
    files['_lc/runner.py'] = PY_RUNNER;
  }

  const info: ProblemInfo = {
    id: q.questionFrontendId,
    slug: q.titleSlug,
    title: q.title,
    difficulty: q.difficulty,
    url,
    lang,
    anyOrder,
    meta,
  };
  files['_lc/problem.json'] = JSON.stringify({ ...info, linesPerTest: meta ? linesPerTest(meta) : 0 }, null, 2) + '\n';

  return { folderName: folderNameFor(q), files, solutionFile, info, warnings };
}

/** Python starter code has empty bodies, which is a syntax error until filled. Add `pass`. */
export function fillPythonBodies(code: string): string {
  const lines = code.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    const m = lines[i].match(/^(\s*)def .*:\s*$/);
    if (!m) continue;
    // Find the next non-blank, non-docstring-only line; if it is not indented deeper, the body is empty.
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    let k = j;
    if (k < lines.length && /^\s*("""|''')/.test(lines[k])) {
      // skip over docstring
      const q = lines[k].trim().slice(0, 3);
      if (!(lines[k].trim().length > 3 && lines[k].trim().endsWith(q))) {
        k++;
        while (k < lines.length && !lines[k].includes(q)) k++;
      }
      k++;
      while (k < lines.length && !lines[k].trim()) k++;
      const indent = m[1].length;
      const nextIndent = k < lines.length ? lines[k].match(/^\s*/)![0].length : 0;
      if (k >= lines.length || nextIndent <= indent) {
        // docstring is the whole body; append pass after it
        for (let x = i + 1; x < k; x++) out.push(lines[x]);
        const bodyIndent = lines[j].match(/^\s*/)![0];
        while (out.length && !out[out.length - 1].trim()) out.pop();
        out.push(bodyIndent + 'pass');
        out.push('');
        i = k - 1;
      }
      continue;
    }
    const indent = m[1].length;
    const nextIndent = j < lines.length ? lines[j].match(/^\s*/)![0].length : 0;
    if (j >= lines.length || nextIndent <= indent) out.push(m[1] + '    pass');
  }
  return out.join('\n');
}
