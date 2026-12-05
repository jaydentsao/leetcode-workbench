// Small HTML helpers for LeetCode problem statements. No DOM available in the
// extension host, so this is a deliberately forgiving regex-based converter.

const ENTITIES: Record<string, string> = {
  nbsp: ' ', lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", le: '≤', ge: '≥',
  ne: '≠', times: '×', minus: '−', hellip: '…', rarr: '→', larr: '←', middot: '·',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', mdash: '—', ndash: '–', infin: '∞',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const SUPERSCRIPT: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻', '+': '⁺', n: 'ⁿ',
};

function superscript(s: string): string {
  return [...s].every((c) => c in SUPERSCRIPT) ? [...s].map((c) => SUPERSCRIPT[c]).join('') : `^(${s})`;
}

/** Plain text, keeping line breaks. Used to find "Output:" values. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<sup>(.*?)<\/sup>/gi, (_, x) => '^' + x)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|pre|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  );
}

/** Convert a LeetCode statement to Markdown that renders well in VS Code's preview. */
export function htmlToMarkdown(html: string): string {
  let s = html.replace(/\r/g, '');

  // <pre> blocks become fenced code, with inner tags stripped.
  const pres: string[] = [];
  s = s.replace(/<pre>([\s\S]*?)<\/pre>/gi, (_, body: string) => {
    const text = decodeEntities(body.replace(/<[^>]+>/g, '')).replace(/^\n+|\n+$/g, '');
    pres.push('\n```text\n' + text + '\n```\n');
    return `\u0000PRE${pres.length - 1}\u0000`;
  });

  s = s
    .replace(/<img[^>]*src="([^"]+)"[^>]*>/gi, '\n![]($1)\n')
    .replace(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    .replace(/<sup>(.*?)<\/sup>/gi, (_, x: string) => superscript(x.replace(/<[^>]+>/g, '')))
    .replace(/<sub>(.*?)<\/sub>/gi, '_$1')
    .replace(/<code>([\s\S]*?)<\/code>/gi, (_, x: string) => '`' + x.replace(/<[^>]+>/g, '') + '`')
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, (_, _t, x: string) => (x.trim() ? `**${x.trim()}**` : ''))
    .replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, (_, _t, x: string) => (x.trim() ? `*${x.trim()}*` : ''))
    .replace(/<li>\s*/gi, '- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<\/?(ul|ol)[^>]*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '  \n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');

  s = decodeEntities(s)
    .replace(/ /g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/^[ \t]+(?=- )/gm, '')
    .replace(/^\t+/gm, '')
    .replace(/^(- .*)\n\n(?=- )/gm, '$1\n')
    .replace(/\n{3,}/g, '\n\n');
  s = s.replace(/\u0000PRE(\d+)\u0000/g, (_, i: string) => pres[Number(i)]);
  return s.trim() + '\n';
}

/**
 * Pull the expected outputs of the examples out of the statement, in order.
 * Returns undefined when the count does not match the number of example inputs,
 * since then we cannot pair them up reliably.
 */
export function extractExampleOutputs(html: string, expectedCount: number): string[] | undefined {
  const text = htmlToText(html);
  const outs: string[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*Output:?\s*(.*)$/);
    if (!m) continue;
    let val = m[1].trim();
    if (!val && i + 1 < lines.length) val = lines[++i].trim(); // design problems: value on next line
    if (val) outs.push(val);
  }
  return outs.length === expectedCount ? outs : undefined;
}
