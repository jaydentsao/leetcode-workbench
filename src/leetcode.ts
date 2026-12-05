// LeetCode GraphQL client. Pure Node (no vscode import) so it can be unit tested.

export interface CodeSnippet {
  langSlug: string;
  code: string;
}

export interface Question {
  questionFrontendId: string;
  title: string;
  titleSlug: string;
  difficulty: string;
  isPaidOnly: boolean;
  content: string | null;
  exampleTestcaseList: string[] | null;
  metaData: string | null;
  codeSnippets: CodeSnippet[] | null;
  topicTags: { name: string }[] | null;
}

export type ProblemRef =
  | { kind: 'slug'; slug: string }
  | { kind: 'number'; id: string };

/**
 * Accepts any of:
 *   https://leetcode.com/problems/two-sum/
 *   https://leetcode.com/problems/two-sum/description/?envType=...
 *   two-sum
 *   1   /   #1   /   "1. Two Sum"
 *   Two Sum
 */
export function parseProblemRef(raw: string): ProblemRef | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  const url = s.match(/\/problems\/([a-z0-9-]+)/i);
  if (url) return { kind: 'slug', slug: url[1].toLowerCase() };
  const num = s.match(/^#?(\d+)\.?(\s|$)/);
  if (num) return { kind: 'number', id: num[1] };
  if (/^[a-z0-9]+(-[a-z0-9]+)*$/i.test(s)) return { kind: 'slug', slug: s.toLowerCase() };
  // A title such as "Two Sum" or "LRU Cache": slugify it.
  const slug = s
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
  return slug ? { kind: 'slug', slug } : undefined;
}

const QUESTION_QUERY = `query questionData($titleSlug: String!) {
  question(titleSlug: $titleSlug) {
    questionFrontendId title titleSlug difficulty isPaidOnly content
    exampleTestcaseList metaData codeSnippets { langSlug code } topicTags { name }
  }
}`;

const SEARCH_QUERY = `query search($filters: QuestionListFilterInput) {
  questionList(categorySlug: "", limit: 20, skip: 0, filters: $filters) {
    data { questionFrontendId titleSlug isPaidOnly }
  }
}`;

export class LeetCodeError extends Error {}

export interface ClientOptions {
  site: string; // e.g. https://leetcode.com
  sessionCookie?: string; // value of LEETCODE_SESSION, optional
  csrfToken?: string;
  fetchImpl?: typeof fetch;
}

export class LeetCodeClient {
  constructor(private readonly opts: ClientOptions) {}

  private async gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const site = this.opts.site.replace(/\/+$/, '');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Referer: `${site}/problemset/`,
      Origin: site,
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    };
    const cookies: string[] = [];
    if (this.opts.sessionCookie) cookies.push(`LEETCODE_SESSION=${this.opts.sessionCookie}`);
    if (this.opts.csrfToken) {
      cookies.push(`csrftoken=${this.opts.csrfToken}`);
      headers['x-csrftoken'] = this.opts.csrfToken;
    }
    if (cookies.length) headers.Cookie = cookies.join('; ');

    const f = this.opts.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await f(`${site}/graphql/`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ query, variables }),
      });
    } catch (e) {
      throw new LeetCodeError(`Could not reach ${site}: ${(e as Error).message}`);
    }
    const text = await res.text();
    if (!res.ok) {
      const hint =
        res.status === 403 || /cloudflare|cf-chl/i.test(text)
          ? ' LeetCode may be rate limiting or showing a bot check; wait a minute and try again.'
          : '';
      throw new LeetCodeError(`LeetCode returned HTTP ${res.status}.${hint}`);
    }
    let json: { data?: T; errors?: { message: string }[] };
    try {
      json = JSON.parse(text);
    } catch {
      throw new LeetCodeError('LeetCode returned a response that is not JSON (possibly a bot check page).');
    }
    if (json.errors?.length) throw new LeetCodeError(json.errors.map((e) => e.message).join('; '));
    return json.data as T;
  }

  async resolveSlug(ref: ProblemRef): Promise<string> {
    if (ref.kind === 'slug') return ref.slug;
    const data = await this.gql<{ questionList: { data: { questionFrontendId: string; titleSlug: string }[] } }>(
      SEARCH_QUERY,
      { filters: { searchKeywords: ref.id } },
    );
    const hit = data.questionList?.data?.find((q) => q.questionFrontendId === ref.id);
    if (!hit) throw new LeetCodeError(`No problem numbered ${ref.id} was found.`);
    return hit.titleSlug;
  }

  async getQuestion(slug: string): Promise<Question> {
    const data = await this.gql<{ question: Question | null }>(QUESTION_QUERY, { titleSlug: slug });
    if (!data.question) throw new LeetCodeError(`No problem with slug "${slug}" was found.`);
    return data.question;
  }
}

/** True when the problem is Premium and we did not get its content (no valid session). */
export function isLocked(q: Question): boolean {
  return q.isPaidOnly && (!q.content || !q.codeSnippets?.length);
}
