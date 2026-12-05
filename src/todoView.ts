// Sidebar view for the to-do list, backed by leetcode-todo.json in the problems folder.
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { parseProblemRef } from './leetcode';
import { findProblemDir, loadInfo } from './runner';
import { labelFor, ProblemDetails, splitRefs, TODO_FILE, TodoItem, TodoList, TodoStatus } from './todo';

export interface TodoDeps {
  /** Folder that holds the problem folders (and the list file). */
  root(): string;
  /** Looks a problem up on LeetCode. */
  fetchDetails(raw: string): Promise<ProblemDetails>;
  /** Runs the normal Open Problem flow for a slug. */
  openProblem(slug: string): Promise<void>;
  log(line: string): void;
}

type Node = { kind: 'item'; item: TodoItem } | { kind: 'solvedGroup'; count: number };

const VIEW_ID = 'leetcodeWorkbench.todo';

export class TodoService implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private list = new TodoList();
  private loadedFrom = '';
  private loadError: string | undefined;
  private watcher: vscode.FileSystemWatcher | undefined;
  private disposables: vscode.Disposable[] = [];
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private view: vscode.TreeView<Node>;
  private writing = false;

  constructor(private readonly deps: TodoDeps) {
    this.view = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: this, showCollapseAll: false });
    this.disposables.push(
      this.view,
      this.changed,
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('leetcodeWorkbench.workspaceFolder')) this.reload();
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.reload()),
    );
    this.reload();
  }

  dispose() {
    this.watcher?.dispose();
    this.disposables.forEach((d) => d.dispose());
  }

  file(): string {
    return path.join(this.deps.root(), TODO_FILE);
  }

  // ---------------------------------------------------------------- persistence

  reload() {
    const file = this.file();
    if (file !== this.loadedFrom) {
      this.watcher?.dispose();
      this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(file)), TODO_FILE));
      const onDisk = () => { if (!this.writing) this.reload(); };
      this.watcher.onDidChange(onDisk);
      this.watcher.onDidCreate(onDisk);
      this.watcher.onDidDelete(onDisk);
      this.loadedFrom = file;
    }
    this.loadError = undefined;
    try {
      this.list = fs.existsSync(file) ? TodoList.parse(fs.readFileSync(file, 'utf8')) : new TodoList();
    } catch (e) {
      this.loadError = `${TODO_FILE} could not be read: ${(e as Error).message}`;
      this.deps.log(this.loadError);
      this.list = new TodoList();
    }
    this.refresh();
  }

  private save() {
    if (this.loadError) {
      vscode.window.showErrorMessage(`${this.loadError} Fix or delete the file before changing the list.`);
      return false;
    }
    const file = this.file();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.writing = true;
    try {
      fs.writeFileSync(file, this.list.serialize());
    } finally {
      setTimeout(() => (this.writing = false), 500);
    }
    this.refresh();
    return true;
  }

  private refresh() {
    const active = this.list.active().length;
    this.view.badge = active ? { value: active, tooltip: `${active} problem${active === 1 ? '' : 's'} to do` } : undefined;
    this.view.message = this.loadError;
    this.view.description = this.list.items.length ? `${this.list.solvedItems().length}/${this.list.items.length} solved` : undefined;
    vscode.commands.executeCommand('setContext', 'leetcodeWorkbench.todoEmpty', this.list.items.length === 0);
    this.changed.fire(undefined);
  }

  // ---------------------------------------------------------------- tree

  getChildren(node?: Node): Node[] {
    if (!node) {
      const nodes: Node[] = this.list.active().map((item) => ({ kind: 'item', item }));
      const solved = this.list.solvedItems().length;
      if (solved) nodes.push({ kind: 'solvedGroup', count: solved });
      return nodes;
    }
    if (node.kind === 'solvedGroup') return this.list.solvedItems().map((item) => ({ kind: 'item', item }));
    return [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === 'solvedGroup') {
      const t = new vscode.TreeItem(`Solved (${node.count})`, vscode.TreeItemCollapsibleState.Collapsed);
      t.id = 'solved-group';
      t.contextValue = 'solvedGroup';
      return t;
    }
    const { item } = node;
    const t = new vscode.TreeItem(labelFor(item), vscode.TreeItemCollapsibleState.None);
    t.id = item.slug;
    t.description = item.difficulty ?? '';
    t.iconPath = icon(item.status);
    t.contextValue = `problem-${item.status}`;
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${labelFor(item)}**`);
    if (item.difficulty) md.appendMarkdown(` · ${item.difficulty}`);
    md.appendMarkdown(`\n\nStatus: ${STATUS_LABEL[item.status]}`);
    md.appendMarkdown(`\n\nAdded ${item.added}${item.solved ? ` · solved ${item.solved}` : ''}`);
    md.appendMarkdown('\n\nClick to open. Passing all local tests marks it solved.');
    t.tooltip = md;
    t.command = { command: 'leetcodeWorkbench.todo.open', title: 'Open', arguments: [node] };
    return t;
  }

  // ---------------------------------------------------------------- commands

  register(): vscode.Disposable[] {
    const withItem = (fn: (item: TodoItem) => unknown) => (node?: Node) => {
      const item = node?.kind === 'item' ? node.item : this.selected();
      if (item) return fn(item);
    };
    const status = (s: TodoStatus) => withItem((item) => this.list.setStatus(item.slug, s) && this.save());
    return [
      vscode.commands.registerCommand('leetcodeWorkbench.todo.add', (arg?: string) => this.add(arg)),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.addCurrent', (uri?: vscode.Uri) => this.addCurrent(uri)),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.open', withItem((item) => this.open(item))),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.openNext', () => this.openNext()),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.openOnLeetCode', withItem((item) => this.openOnSite(item))),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.markSolved', status('solved')),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.markAttempted', status('attempted')),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.markTodo', status('todo')),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.moveUp', withItem((item) => this.list.move(item.slug, -1) && this.save())),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.moveDown', withItem((item) => this.list.move(item.slug, 1) && this.save())),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.moveToTop', withItem((item) => this.list.moveToTop(item.slug) && this.save())),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.remove', withItem((item) => this.list.remove(item.slug) && this.save())),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.editFile', () => this.editFile()),
      vscode.commands.registerCommand('leetcodeWorkbench.todo.refresh', () => this.reload()),
    ];
  }

  private selected(): TodoItem | undefined {
    const n = this.view.selection[0];
    return n?.kind === 'item' ? n.item : undefined;
  }

  async add(arg?: string) {
    let raw = arg;
    if (!raw) {
      const clip = (await vscode.env.clipboard.readText()).trim();
      raw = await vscode.window.showInputBox({
        title: 'Add to LeetCode to-do list',
        prompt: 'Problem URL, number, slug or title. Add several at once by separating them with commas.',
        placeHolder: '1, lru-cache, https://leetcode.com/problems/merge-intervals/',
        value: /leetcode\.(com|cn)\/problems\//.test(clip) ? clip : '',
        ignoreFocusOut: true,
      });
    }
    if (!raw) return;
    const refs = splitRefs(raw);
    const added: string[] = [];
    const already: string[] = [];
    const failed: string[] = [];
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Adding to to-do list…' },
      async (progress) => {
        for (const r of refs) {
          progress.report({ message: r });
          const ref = parseProblemRef(r);
          if (!ref) { failed.push(`"${r}" does not look like a LeetCode problem`); continue; }
          let details: ProblemDetails;
          try {
            details = await this.deps.fetchDetails(r);
          } catch (e) {
            // Offline or rate limited: a slug is still enough to add it; details fill in when it is opened.
            if (ref.kind !== 'slug') { failed.push(`${r}: ${(e as Error).message}`); continue; }
            this.deps.log(`Added ${ref.slug} without details: ${(e as Error).message}`);
            details = { slug: ref.slug };
          }
          (this.list.add(details) ? added : already).push(labelFor(this.list.find(details.slug)!));
        }
      },
    );
    if (added.length || already.length) this.save();
    const parts: string[] = [];
    if (added.length) parts.push(`Added ${added.join('; ')}.`);
    if (already.length) parts.push(`Already on the list: ${already.join('; ')}.`);
    if (parts.length) vscode.window.setStatusBarMessage(`$(checklist) ${parts.join(' ')}`, 6000);
    if (failed.length) vscode.window.showErrorMessage(`Could not add: ${failed.join('; ')}`);
    if (added.length) vscode.commands.executeCommand(`${VIEW_ID}.focus`);
  }

  private async addCurrent(uri?: vscode.Uri) {
    const file = uri?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
    const dir = file && findProblemDir(file);
    const info = dir ? readInfo(dir) : undefined;
    if (!info) {
      vscode.window.showErrorMessage('Open a file from a problem folder created by "LeetCode: Open Problem…".');
      return;
    }
    const added = this.list.add({ slug: info.slug, id: info.id, title: info.title, difficulty: info.difficulty });
    if (added) this.list.setStatus(info.slug, 'attempted');
    this.save();
    vscode.window.setStatusBarMessage(`$(checklist) ${added ? 'Added' : 'Already on the list:'} ${info.title}`, 5000);
  }

  private async open(item: TodoItem) {
    const dir = this.findFolder(item);
    if (!dir) return this.deps.openProblem(item.slug);
    const info = readInfo(dir);
    const solution = fs.readdirSync(dir).find((f) => /^solution\.[a-z]+$/.test(f));
    if (!solution) return this.deps.openProblem(item.slug);
    if (info) this.problemOpened(info);
    const doc = await vscode.workspace.openTextDocument(path.join(dir, solution));
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One });
    const readme = path.join(dir, 'README.md');
    if (fs.existsSync(readme)) await vscode.commands.executeCommand('markdown.showPreviewToSide', vscode.Uri.file(readme));
  }

  private async openNext() {
    const next = this.list.active()[0];
    if (!next) {
      const pick = await vscode.window.showInformationMessage('Nothing left on your LeetCode to-do list.', 'Add problems');
      if (pick) await this.add();
      return;
    }
    await this.open(next);
  }

  private openOnSite(item: TodoItem) {
    const site = vscode.workspace.getConfiguration('leetcodeWorkbench').get<string>('site', 'https://leetcode.com');
    vscode.env.openExternal(vscode.Uri.parse(`${site.replace(/\/+$/, '')}/problems/${item.slug}/`));
  }

  private async editFile() {
    const file = this.file();
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, this.list.serialize());
    }
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
  }

  /** Finds the problem's folder: <id>-<slug> when the id is known, otherwise any *-<slug> folder. */
  private findFolder(item: TodoItem): string | undefined {
    const root = this.deps.root();
    if (item.id) {
      const dir = path.join(root, `${item.id.padStart(4, '0')}-${item.slug}`);
      if (fs.existsSync(path.join(dir, '_lc', 'problem.json'))) return dir;
    }
    try {
      for (const name of fs.readdirSync(root)) {
        if (!name.endsWith(`-${item.slug}`)) continue;
        const dir = path.join(root, name);
        if (fs.existsSync(path.join(dir, '_lc', 'problem.json'))) return dir;
      }
    } catch { /* root does not exist yet */ }
    return undefined;
  }

  // ---------------------------------------------------------------- hooks from the rest of the extension

  /** A problem folder was opened or created. Marks a to-do item attempted and fills in its details. */
  problemOpened(p: ProblemDetails) {
    const a = this.list.updateDetails(p);
    const b = this.list.recordOpened(p.slug);
    if (a || b) this.save();
  }

  /** Local tests finished. Returns a short note when the list changed. */
  testsRan(slug: string, allPassed: boolean): string | undefined {
    const item = this.list.find(slug);
    if (!item) return undefined;
    const before = item.status;
    const after = this.list.recordRun(slug, allPassed);
    if (after === before) return undefined;
    this.save();
    return after === 'solved' ? `Marked ${labelFor(item)} solved on your to-do list` : undefined;
  }
}

const STATUS_LABEL: Record<TodoStatus, string> = { todo: 'to do', attempted: 'attempted', solved: 'solved' };

function icon(s: TodoStatus): vscode.ThemeIcon {
  if (s === 'solved') return new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'));
  if (s === 'attempted') return new vscode.ThemeIcon('circle-large-filled', new vscode.ThemeColor('charts.yellow'));
  return new vscode.ThemeIcon('circle-large-outline');
}

function readInfo(dir: string) {
  try {
    return loadInfo(dir);
  } catch {
    return undefined;
  }
}
