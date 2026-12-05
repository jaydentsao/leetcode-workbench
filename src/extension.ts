import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { analyzeSource, FileResult, overall } from './complexity/analyze';
import { Lang } from './complexity/ir';
import { isLocked, LeetCodeClient, LeetCodeError, parseProblemRef } from './leetcode';
import { findProblemDir, formatReport, loadInfo, runTests } from './runner';
import { buildProblem, LANGS } from './workspace';
import { TodoService } from './todoView';

const SECRET_SESSION = 'leetcodeWorkbench.session';
const SECRET_CSRF = 'leetcodeWorkbench.csrf';

let output: vscode.OutputChannel;
let todo: TodoService | undefined;

function cfg() {
  return vscode.workspace.getConfiguration('leetcodeWorkbench');
}

export function activate(context: vscode.ExtensionContext) {
  output = vscode.window.createOutputChannel('LeetCode');
  context.subscriptions.push(output);

  todo = new TodoService({
    root: problemsRoot,
    log: (line) => output.appendLine(line),
    openProblem: (slug) => openProblem(context, slug),
    fetchDetails: async (raw) => {
      const ref = parseProblemRef(raw);
      if (!ref) throw new Error('not a LeetCode problem');
      const api = await client(context);
      const q = await api.getQuestion(await api.resolveSlug(ref));
      return { slug: q.titleSlug, id: q.questionFrontendId, title: q.title, difficulty: q.difficulty };
    },
  });
  context.subscriptions.push(todo, ...todo.register());

  const analysis = new ComplexityService();
  context.subscriptions.push(analysis);

  context.subscriptions.push(
    vscode.commands.registerCommand('leetcodeWorkbench.openProblem', (arg?: string) => openProblem(context, arg)),
    vscode.commands.registerCommand('leetcodeWorkbench.runTests', (uri?: vscode.Uri) => runTestsCommand(uri)),
    vscode.commands.registerCommand('leetcodeWorkbench.analyzeComplexity', (uri?: vscode.Uri, fnName?: string) => analysis.showReport(uri, fnName)),
    vscode.commands.registerCommand('leetcodeWorkbench.showDescription', (uri?: vscode.Uri) => showDescription(uri)),
    vscode.commands.registerCommand('leetcodeWorkbench.setSessionCookie', () => setSession(context)),
    vscode.commands.registerCommand('leetcodeWorkbench.clearSessionCookie', async () => {
      await context.secrets.delete(SECRET_SESSION);
      await context.secrets.delete(SECRET_CSRF);
      vscode.window.showInformationMessage('LeetCode session cookie cleared.');
    }),
    vscode.languages.registerCodeLensProvider([{ language: 'cpp' }, { language: 'python' }], analysis),
    vscode.languages.registerHoverProvider([{ language: 'cpp' }, { language: 'python' }], analysis),
  );

  // A Run Tests lens at the top of solution files.
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider([{ pattern: '**/solution.{cpp,py}' }], {
      provideCodeLenses(doc) {
        if (!findProblemDir(doc.uri.fsPath)) return [];
        const r = new vscode.Range(0, 0, 0, 0);
        return [
          new vscode.CodeLens(r, { title: '▶ Run tests', command: 'leetcodeWorkbench.runTests', arguments: [doc.uri] }),
          new vscode.CodeLens(r, { title: '📄 Description', command: 'leetcodeWorkbench.showDescription', arguments: [doc.uri] }),
        ];
      },
    }),
  );
}

export function deactivate() {}

// ------------------------------------------------------------------ open problem

async function client(context: vscode.ExtensionContext) {
  return new LeetCodeClient({
    site: cfg().get<string>('site', 'https://leetcode.com'),
    sessionCookie: await context.secrets.get(SECRET_SESSION),
    csrfToken: await context.secrets.get(SECRET_CSRF),
  });
}

function problemsRoot(): string {
  const configured = cfg().get<string>('workspaceFolder', '').trim();
  if (configured) return configured.replace(/^~(?=$|[\\/])/, os.homedir());
  const ws = vscode.workspace.workspaceFolders?.[0];
  if (ws) return ws.uri.fsPath;
  return path.join(os.homedir(), 'leetcode');
}

async function openProblem(context: vscode.ExtensionContext, arg?: string) {
  let raw = arg;
  if (!raw) {
    const clip = (await vscode.env.clipboard.readText()).trim();
    raw = await vscode.window.showInputBox({
      title: 'Open LeetCode problem',
      prompt: 'Problem URL, number, slug or title (e.g. 1, two-sum, https://leetcode.com/problems/lru-cache/)',
      value: /leetcode\.(com|cn)\/problems\//.test(clip) ? clip : '',
      ignoreFocusOut: true,
    });
  }
  if (!raw) return;
  const ref = parseProblemRef(raw);
  if (!ref) {
    vscode.window.showErrorMessage(`"${raw}" does not look like a LeetCode problem.`);
    return;
  }

  try {
    const api = await client(context);
    const q = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Fetching problem from LeetCode…' },
      async () => api.getQuestion(await api.resolveSlug(ref)),
    );
    if (isLocked(q)) {
      const pick = await vscode.window.showErrorMessage(
        `"${q.title}" is a Premium problem. LeetCode only returns it with a signed-in Premium session.`,
        'Set session cookie',
      );
      if (pick) await setSession(context);
      return;
    }

    let lang = cfg().get<string>('defaultLanguage', 'cpp');
    const available = (q.codeSnippets ?? []).map((s) => s.langSlug);
    if (cfg().get<boolean>('askLanguageEachTime', false) || !available.includes(lang)) {
      const items = available.map((l) => ({
        label: LANGS[l]?.label ?? l,
        description: LANGS[l]?.runnable ? 'tests + complexity' : 'starter code only',
        slug: l,
      }));
      items.sort((a, b) => Number(LANGS[b.slug]?.runnable ?? 0) - Number(LANGS[a.slug]?.runnable ?? 0));
      const pick = await vscode.window.showQuickPick(items, { title: 'Language', placeHolder: 'Pick a language' });
      if (!pick) return;
      lang = pick.slug;
    }

    const built = buildProblem(q, lang, cfg().get<string>('site', 'https://leetcode.com'));
    const root = problemsRoot();
    const dir = path.join(root, built.folderName);
    const solutionPath = path.join(dir, built.solutionFile);

    let writeSolution = true;
    if (fs.existsSync(solutionPath)) {
      const choice = await vscode.window.showWarningMessage(
        `${built.folderName}/${built.solutionFile} already exists.`,
        { modal: true },
        'Open existing',
        'Reset to starter code',
      );
      if (!choice) return;
      writeSolution = choice === 'Reset to starter code';
    }
    for (const [rel, content] of Object.entries(built.files)) {
      const p = path.join(dir, rel);
      if (rel === built.solutionFile && !writeSolution) continue;
      if (rel === 'tests.txt' && fs.existsSync(p) && !writeSolution) continue; // keep the user's own cases
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, content);
    }

    todo?.problemOpened({ slug: q.titleSlug, id: q.questionFrontendId, title: q.title, difficulty: q.difficulty });
    const doc = await vscode.workspace.openTextDocument(solutionPath);
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One });
    await vscode.commands.executeCommand('markdown.showPreviewToSide', vscode.Uri.file(path.join(dir, 'README.md')));
    for (const w of built.warnings) output.appendLine(`[${built.folderName}] ${w}`);
    if (built.warnings.length) vscode.window.showWarningMessage(built.warnings.join(' '));

    const inWorkspace = vscode.workspace.workspaceFolders?.some((f) => dir.startsWith(f.uri.fsPath));
    if (!inWorkspace) {
      const pick = await vscode.window.showInformationMessage(`Created ${dir}. It is outside the open workspace.`, 'Open folder', 'Add to workspace');
      if (pick === 'Open folder') vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(dir));
      if (pick === 'Add to workspace') vscode.workspace.updateWorkspaceFolders(vscode.workspace.workspaceFolders?.length ?? 0, 0, { uri: vscode.Uri.file(dir) });
    }
  } catch (e) {
    const msg = e instanceof LeetCodeError ? e.message : `Failed to open problem: ${(e as Error).message}`;
    vscode.window.showErrorMessage(msg);
  }
}

async function setSession(context: vscode.ExtensionContext) {
  const session = await vscode.window.showInputBox({
    title: 'LeetCode session (1/2)',
    prompt: 'Value of the LEETCODE_SESSION cookie from leetcode.com (DevTools → Application → Cookies). Stored in VS Code secret storage.',
    password: true,
    ignoreFocusOut: true,
  });
  if (!session) return;
  const csrf = await vscode.window.showInputBox({
    title: 'LeetCode session (2/2)',
    prompt: 'Value of the csrftoken cookie (optional, press Enter to skip)',
    password: true,
    ignoreFocusOut: true,
  });
  await context.secrets.store(SECRET_SESSION, session.trim());
  if (csrf) await context.secrets.store(SECRET_CSRF, csrf.trim());
  vscode.window.showInformationMessage('LeetCode session saved. Premium problems you have access to can now be opened.');
}

// ------------------------------------------------------------------ run tests / description

function targetFile(uri?: vscode.Uri): string | undefined {
  return uri?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
}

async function runTestsCommand(uri?: vscode.Uri) {
  const file = targetFile(uri);
  const dir = file && findProblemDir(file);
  if (!dir) {
    vscode.window.showErrorMessage('Open a solution file from a problem folder created by "LeetCode: Open Problem…".');
    return;
  }
  await vscode.workspace.saveAll(false);
  output.clear();
  output.show(true);
  output.appendLine('Running tests…');
  try {
    const report = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'LeetCode: running tests' },
      () =>
        runTests(dir, {
          cppCompiler: cfg().get<string>('cpp.compiler', 'g++'),
          cppFlags: cfg().get<string[]>('cpp.flags', ['-std=c++17', '-O2', '-Wall']),
          python: cfg().get<string>('python.command', 'python3'),
          timeoutMs: cfg().get<number>('runTimeoutSeconds', 10) * 1000,
        }),
    );
    output.clear();
    output.appendLine(formatReport(report));
    const graded = report.outcomes.filter((o) => o.status === 'pass' || o.status === 'fail');
    const passed = graded.filter((o) => o.status === 'pass').length;
    const allPassed = !report.compileError && !report.runtimeError && graded.length > 0 && passed === graded.length;
    const note = todo?.testsRan(report.info.slug, allPassed);
    if (report.compileError) vscode.window.showErrorMessage('Compile error. See the LeetCode output panel.');
    else if (report.runtimeError) vscode.window.showErrorMessage('Runtime error. See the LeetCode output panel.');
    else if (allPassed) vscode.window.setStatusBarMessage(`$(check) ${passed}/${graded.length} tests passed${note ? `. ${note}` : ''}`, 8000);
    else if (graded.length) vscode.window.setStatusBarMessage(`$(error) ${passed}/${graded.length} tests passed`, 8000);
  } catch (e) {
    output.appendLine((e as Error).message);
    vscode.window.showErrorMessage((e as Error).message);
  }
}

async function showDescription(uri?: vscode.Uri) {
  const file = targetFile(uri);
  const dir = file && findProblemDir(file);
  if (!dir) return;
  await vscode.commands.executeCommand('markdown.showPreviewToSide', vscode.Uri.file(path.join(dir, 'README.md')));
}

// ------------------------------------------------------------------ complexity

const hintDecoration = vscode.window.createTextEditorDecorationType({
  after: { margin: '0 0 0 2em', color: new vscode.ThemeColor('editorCodeLens.foreground'), fontStyle: 'italic' },
  rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
});

class ComplexityService implements vscode.CodeLensProvider, vscode.HoverProvider, vscode.Disposable {
  private cache = new Map<string, { version: number; result: FileResult }>();
  private disposables: vscode.Disposable[] = [];
  private timer: NodeJS.Timeout | undefined;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.changed.event;

  constructor() {
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor(() => this.decorateSoon()),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document === vscode.window.activeTextEditor?.document) this.decorateSoon();
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('leetcodeWorkbench')) { this.changed.fire(); this.decorateSoon(); }
      }),
      this.changed,
    );
    this.decorateSoon();
  }

  dispose() {
    this.disposables.forEach((d) => d.dispose());
  }

  private lang(doc: vscode.TextDocument): Lang | undefined {
    return doc.languageId === 'cpp' ? 'cpp' : doc.languageId === 'python' ? 'python' : undefined;
  }

  analyze(doc: vscode.TextDocument): FileResult | undefined {
    const lang = this.lang(doc);
    if (!lang) return undefined;
    const key = doc.uri.toString();
    const c = this.cache.get(key);
    if (c && c.version === doc.version) return c.result;
    try {
      const result = analyzeSource(doc.getText(), lang);
      this.cache.set(key, { version: doc.version, result });
      return result;
    } catch (e) {
      output.appendLine(`Complexity analysis failed: ${(e as Error).stack}`);
      return undefined;
    }
  }

  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    if (!cfg().get<boolean>('complexity.codeLens', true)) return [];
    const r = this.analyze(doc);
    if (!r) return [];
    return r.functions
      .filter((f) => f.name !== '__init__' || r.functions.length === 1)
      .map((f) => {
        const range = new vscode.Range(f.line, 0, f.line, 0);
        return new vscode.CodeLens(range, {
          title: `⏱ ${f.complexity} time (estimate)`,
          tooltip: `${f.summary}\nClick for the line-by-line breakdown. This is a heuristic estimate, not a proof.`,
          command: 'leetcodeWorkbench.analyzeComplexity',
          arguments: [doc.uri, f.name],
        });
      });
  }

  provideHover(doc: vscode.TextDocument, pos: vscode.Position): vscode.Hover | undefined {
    const r = this.analyze(doc);
    if (!r) return undefined;
    const notes = r.functions.flatMap((f) => f.notes.filter((n) => n.line === pos.line && n.label !== 'recursive'));
    if (!notes.length) return undefined;
    const md = new vscode.MarkdownString(notes.map((n) => `⏱ ${n.detail}${n.cost ? ` — **${n.cost}** for this loop` : ''}`).join('\n\n'));
    return new vscode.Hover(md);
  }

  private decorateSoon() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.decorate(), 300);
  }

  private decorate() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    if (!cfg().get<boolean>('complexity.inlineHints', true)) {
      editor.setDecorations(hintDecoration, []);
      return;
    }
    const r = this.analyze(editor.document);
    if (!r) return;
    const byLine = new Map<number, string[]>();
    for (const f of r.functions) {
      for (const n of f.notes) {
        if (n.label === 'recursive') continue;
        const text = n.cost ? `${n.label} → ${n.cost}` : n.label;
        if (n.label === '×1' && n.cost === 'O(1)') continue;
        byLine.set(n.line, [...(byLine.get(n.line) ?? []), text]);
      }
    }
    const decos: vscode.DecorationOptions[] = [];
    for (const [line, texts] of byLine) {
      if (line >= editor.document.lineCount) continue;
      const end = editor.document.lineAt(line).range.end;
      decos.push({ range: new vscode.Range(end, end), renderOptions: { after: { contentText: `⏱ ${[...new Set(texts)].join(', ')}` } } });
    }
    editor.setDecorations(hintDecoration, decos);
  }

  async showReport(uri?: vscode.Uri, fnName?: string) {
    const doc = uri ? await vscode.workspace.openTextDocument(uri) : vscode.window.activeTextEditor?.document;
    if (!doc) return;
    const r = this.analyze(doc);
    if (!r) {
      vscode.window.showErrorMessage('Complexity analysis supports C++ and Python files.');
      return;
    }
    let entry: string | undefined;
    const dir = findProblemDir(doc.uri.fsPath);
    if (dir) {
      try {
        const m = loadInfo(dir).meta;
        if (m?.kind === 'function') entry = m.name;
      } catch { /* ignore */ }
    }
    const main = overall(r, fnName ?? entry);
    const lines: string[] = ['# Time complexity (estimate)', ''];
    if (main) lines.push(`**${main.name}: ${main.complexity}**, ${main.summary}.`, '');
    lines.push('> n is the input size. When there are several inputs (an m × n grid, two arrays, a value and an array) they are all treated as n, so O(n²) on a grid means O(m·n). Hash maps and sets are counted as O(1) per operation (average case).', '');
    for (const f of r.functions) {
      lines.push(`## ${f.name}() — ${f.complexity}`, '', f.summary, '');
      for (const n of f.notes) lines.push(`- line ${n.line + 1}: ${n.detail}${n.cost ? ` → **${n.cost}**` : ''}`);
      lines.push('');
    }
    lines.push('---', '', 'This is a static heuristic: it looks at loop bounds, nesting, recursion shape and known library costs. It does not run your code. Check the breakdown above when the result looks off; amortized patterns it does not recognize are usually over-estimated, not under-estimated.');
    const md = await vscode.workspace.openTextDocument({ content: lines.join('\n'), language: 'markdown' });
    await vscode.commands.executeCommand('markdown.showPreviewToSide', md.uri);
  }
}
