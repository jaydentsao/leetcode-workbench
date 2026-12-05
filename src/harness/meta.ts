// LeetCode's per-problem "metaData" JSON describes the function signature (or,
// for design problems, the class and its methods). The test runners are
// generated from it.

export interface Param {
  name: string;
  type: string;
}

export interface FunctionMeta {
  kind: 'function';
  name: string;
  params: Param[];
  returnType: string;
  /** For in-place problems ("modify nums in place") the answer is this argument. */
  outputParamIndex?: number;
}

export interface DesignMeta {
  kind: 'design';
  className: string;
  ctorParams: Param[];
  methods: { name: string; params: Param[]; returnType: string }[];
}

export type ProblemMeta = FunctionMeta | DesignMeta;

export function parseMeta(raw: string | null | undefined): ProblemMeta | undefined {
  if (!raw) return undefined;
  let m: any;
  try {
    m = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const params = (ps: any[] | undefined): Param[] =>
    (ps ?? []).map((p) => ({ name: String(p.name), type: String(p.type) }));
  if (m.systemdesign || m.classname) {
    return {
      kind: 'design',
      className: m.classname,
      ctorParams: params(m.constructor?.params),
      methods: (m.methods ?? []).map((x: any) => ({
        name: x.name,
        params: params(x.params),
        returnType: x.return?.type ?? 'void',
      })),
    };
  }
  if (!m.name) return undefined;
  return {
    kind: 'function',
    name: m.name,
    params: params(m.params),
    returnType: m.return?.type ?? 'void',
    outputParamIndex: typeof m.output?.paramindex === 'number' ? m.output.paramindex : undefined,
  };
}

/** Number of input lines per test case. */
export function linesPerTest(meta: ProblemMeta): number {
  return meta.kind === 'design' ? 2 : meta.params.length;
}

/** Map a LeetCode type name to C++. Returns undefined when we have no converter for it. */
export function cppType(t: string): string | undefined {
  const s = t.trim();
  const lower = s.toLowerCase();
  if (s.endsWith('[]')) {
    const inner = cppType(s.slice(0, -2));
    return inner && `vector<${inner}>`;
  }
  const list = s.match(/^list<(.+)>$/i);
  if (list) {
    const inner = cppType(list[1]);
    return inner && `vector<${inner}>`;
  }
  switch (lower) {
    case 'integer':
    case 'int':
      return 'int';
    case 'long':
      return 'long long';
    case 'double':
    case 'float':
      return 'double';
    case 'boolean':
    case 'bool':
      return 'bool';
    case 'string':
      return 'string';
    case 'character':
    case 'char':
      return 'char';
    case 'void':
      return 'void';
    case 'listnode':
      return 'ListNode*';
    case 'treenode':
      return 'TreeNode*';
    default:
      return undefined;
  }
}

/** Types the generated runners cannot build from text input. */
export function unsupportedTypes(meta: ProblemMeta): string[] {
  const all =
    meta.kind === 'function'
      ? [...meta.params.map((p) => p.type), meta.returnType]
      : [...meta.ctorParams.map((p) => p.type), ...meta.methods.flatMap((m) => [...m.params.map((p) => p.type), m.returnType])];
  return [...new Set(all.filter((t) => !cppType(t)))];
}
