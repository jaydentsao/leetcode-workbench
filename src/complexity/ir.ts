// Language-neutral structure the analyzer works on. Parsers for C++ and Python produce it.

export type Lang = 'cpp' | 'python';

export interface LoopNode {
  kind: 'loop';
  line: number;
  loopKind: 'for' | 'foreach' | 'while' | 'do';
  header: string;
  /** C-style for: init; cond; update */
  init?: string;
  cond?: string;
  update?: string;
  /** foreach / Python for: what is iterated */
  iter?: string;
  target?: string;
  body: IRNode[];
  bodyText: string;
}

export interface StmtNode {
  kind: 'stmt';
  line: number;
  text: string;
}

export interface BlockNode {
  kind: 'block';
  line: number;
  /** if/elif/while condition text, if any */
  cond?: string;
  body: IRNode[];
}

export type IRNode = LoopNode | StmtNode | BlockNode;

export interface IRFunction {
  name: string;
  /** Other names that refer to this function inside its body (e.g. `self` in a C++ Y-combinator lambda). */
  aliases: string[];
  line: number;
  endLine: number;
  params: string[];
  /** Raw (comment/string-stripped) source of the body. */
  text: string;
  body: IRNode[];
  decorators: string[];
  isMethod: boolean;
}

export interface IRFile {
  lang: Lang;
  functions: IRFunction[];
  /** name -> container kind, gathered from declarations across the file */
  types: Map<string, string>;
}
