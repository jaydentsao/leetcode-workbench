// The to-do list of problems to solve. Pure (no vscode import) so it can be unit tested.
// Stored as leetcode-todo.json in the problems folder, so it can be committed with your solutions.

export type TodoStatus = 'todo' | 'attempted' | 'solved';

export interface TodoItem {
  slug: string;
  id?: string;
  title?: string;
  difficulty?: string;
  status: TodoStatus;
  added: string; // ISO date
  solved?: string; // ISO date, set when the item becomes solved
}

export const TODO_FILE = 'leetcode-todo.json';

const STATUSES: TodoStatus[] = ['todo', 'attempted', 'solved'];

export interface ProblemDetails {
  slug: string;
  id?: string;
  title?: string;
  difficulty?: string;
}

export class TodoList {
  constructor(public items: TodoItem[] = []) {}

  /** Lenient parse: skips entries without a slug, defaults a missing or unknown status to "todo". */
  static parse(text: string): TodoList {
    if (!text.trim()) return new TodoList();
    const json = JSON.parse(text);
    const raw: unknown[] = Array.isArray(json) ? json : Array.isArray(json?.problems) ? json.problems : [];
    const items: TodoItem[] = [];
    const seen = new Set<string>();
    for (const r of raw) {
      const e = (typeof r === 'string' ? { slug: r } : r) as Partial<TodoItem> | null;
      if (!e || typeof e.slug !== 'string' || !e.slug.trim()) continue;
      const slug = e.slug.trim().toLowerCase();
      if (seen.has(slug)) continue;
      seen.add(slug);
      const item: TodoItem = {
        slug,
        status: STATUSES.includes(e.status as TodoStatus) ? (e.status as TodoStatus) : 'todo',
        added: typeof e.added === 'string' ? e.added : today(),
      };
      if (e.id !== undefined) item.id = String(e.id);
      if (typeof e.title === 'string') item.title = e.title;
      if (typeof e.difficulty === 'string') item.difficulty = e.difficulty;
      if (typeof e.solved === 'string') item.solved = e.solved;
      items.push(item);
    }
    return new TodoList(items);
  }

  serialize(): string {
    return JSON.stringify({ problems: this.items }, null, 2) + '\n';
  }

  find(slug: string): TodoItem | undefined {
    return this.items.find((i) => i.slug === slug);
  }

  /** Items not solved yet, in list order. */
  active(): TodoItem[] {
    return this.items.filter((i) => i.status !== 'solved');
  }

  /** Solved items, most recently solved first. */
  solvedItems(): TodoItem[] {
    return this.items
      .filter((i) => i.status === 'solved')
      .sort((a, b) => (b.solved ?? '').localeCompare(a.solved ?? ''));
  }

  /** Adds at the end of the list. Returns false (and refreshes details) when it is already there. */
  add(p: ProblemDetails, now = today()): boolean {
    const existing = this.find(p.slug);
    if (existing) {
      this.updateDetails(p);
      return false;
    }
    const item: TodoItem = { slug: p.slug, status: 'todo', added: now };
    this.items.push(item);
    this.updateDetails(p);
    return true;
  }

  updateDetails(p: ProblemDetails): boolean {
    const item = this.find(p.slug);
    if (!item) return false;
    let changed = false;
    for (const k of ['id', 'title', 'difficulty'] as const) {
      if (p[k] && item[k] !== p[k]) {
        item[k] = p[k];
        changed = true;
      }
    }
    return changed;
  }

  remove(slug: string): boolean {
    const n = this.items.length;
    this.items = this.items.filter((i) => i.slug !== slug);
    return this.items.length !== n;
  }

  setStatus(slug: string, status: TodoStatus, now = today()): boolean {
    const item = this.find(slug);
    if (!item || item.status === status) return false;
    item.status = status;
    if (status === 'solved') item.solved = now;
    else delete item.solved;
    return true;
  }

  /** Opening a problem from the list counts as starting it. */
  recordOpened(slug: string): boolean {
    const item = this.find(slug);
    return item?.status === 'todo' ? this.setStatus(slug, 'attempted') : false;
  }

  /**
   * Called after a local test run. All graded cases passing marks the problem solved; anything else
   * marks a to-do problem attempted. A solved problem is never moved back automatically.
   */
  recordRun(slug: string, allPassed: boolean, now = today()): TodoStatus | undefined {
    const item = this.find(slug);
    if (!item) return undefined;
    if (allPassed) this.setStatus(slug, 'solved', now);
    else if (item.status === 'todo') this.setStatus(slug, 'attempted');
    return item.status;
  }

  /** Moves an unsolved item up (delta < 0) or down among the unsolved items. */
  move(slug: string, delta: number): boolean {
    const active = this.active();
    const from = active.findIndex((i) => i.slug === slug);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= active.length) return false;
    const a = this.items.indexOf(active[from]);
    const b = this.items.indexOf(active[to]);
    [this.items[a], this.items[b]] = [this.items[b], this.items[a]];
    return true;
  }

  /** Moves an unsolved item to the top of the list. */
  moveToTop(slug: string): boolean {
    const i = this.items.findIndex((x) => x.slug === slug);
    if (i <= 0) return false;
    const [item] = this.items.splice(i, 1);
    this.items.unshift(item);
    return true;
  }
}

/** Splits what the user typed or pasted into separate problem references (one per line or comma). */
export function splitRefs(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function labelFor(item: TodoItem): string {
  if (item.title) return item.id ? `${item.id}. ${item.title}` : item.title;
  return item.slug;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}
