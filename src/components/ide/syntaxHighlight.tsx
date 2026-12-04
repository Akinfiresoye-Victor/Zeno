import React from 'react';

const PY_KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
  'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally',
  'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal',
  'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield', 'match', 'case',
]);

const PY_BUILTINS = new Set([
  'self', 'cls', 'print', 'len', 'range', 'enumerate', 'zip', 'map', 'filter',
  'list', 'dict', 'set', 'tuple', 'str', 'int', 'float', 'bool', 'bytes',
  'open', 'isinstance', 'issubclass', 'super', 'type', 'Exception', 'ValueError',
  'TypeError', 'KeyError', 'Path',
]);

const JS_KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'default', 'delete', 'do', 'else', 'export', 'extends', 'false', 'finally',
  'for', 'from', 'function', 'if', 'implements', 'import', 'in', 'instanceof',
  'interface', 'let', 'new', 'null', 'of', 'package', 'private', 'protected',
  'public', 'return', 'static', 'super', 'switch', 'this', 'throw', 'true',
  'try', 'type', 'typeof', 'undefined', 'var', 'void', 'while', 'with', 'yield',
]);

const SH_KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'do', 'done', 'while', 'case',
  'esac', 'function', 'return', 'echo', 'export', 'local', 'cd', 'ls', 'python',
  'pytest', 'git', 'npm', 'node', 'pip',
]);

// Combined tokenizer regex: comments, strings, decorators, numbers, identifiers/words
const TOKEN_REGEX =
  /(#[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|@[a-zA-Z_]\w*|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_]\w*\b)/g;

export function highlightCodeLine(code: string, ext: string, isLight = false): React.ReactNode[] {
  const lowerExt = ext.toLowerCase();
  const isPython = lowerExt === '.py';
  const isJsTs = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'].includes(lowerExt);
  const isJson = lowerExt === '.json';
  const isShell = ['.sh', '.bash', '.ps1', '.bat', '.cmd'].includes(lowerExt);

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  TOKEN_REGEX.lastIndex = 0;
  let key = 0;

  while ((match = TOKEN_REGEX.exec(code)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(code.slice(lastIndex, match.index));
    }
    const tok = match[0];
    let color: string | null = null;

    if (
      (tok.startsWith('#') && (isPython || isShell || lowerExt === '.yaml' || lowerExt === '.yml' || lowerExt === '.toml')) ||
      ((tok.startsWith('//') || tok.startsWith('/*')) && (isJsTs || lowerExt === '.css' || lowerExt === '.c' || lowerExt === '.cpp' || lowerExt === '.rs' || lowerExt === '.go' || lowerExt === '.java'))
    ) {
      color = isLight ? '#64748b' : '#6b7280'; // slate comment
    } else if (
      tok.startsWith('"') ||
      tok.startsWith("'") ||
      tok.startsWith('`')
    ) {
      if (isJson && code.slice(match.index + tok.length).trimStart().startsWith(':')) {
        color = isLight ? '#0369a1' : '#7dd3fc'; // JSON property key
      } else {
        color = isLight ? '#15803d' : '#a3e635'; // green string
      }
    } else if (tok.startsWith('@') && isPython) {
      color = isLight ? '#b45309' : '#fbbf24'; // amber decorator
    } else if (/^\d/.test(tok)) {
      color = isLight ? '#c2410c' : '#fb923c'; // orange number
    } else if (isPython && PY_KEYWORDS.has(tok)) {
      color = isLight ? '#7e22ce' : '#c084fc'; // violet keyword
    } else if (isPython && PY_BUILTINS.has(tok)) {
      color = isLight ? '#0284c7' : '#38bdf8'; // cyan builtin
    } else if (isJsTs && JS_KEYWORDS.has(tok)) {
      color = isLight ? '#7e22ce' : '#c084fc';
    } else if (isShell && SH_KEYWORDS.has(tok)) {
      color = isLight ? '#0284c7' : '#38bdf8';
    } else if (isJson && (tok === 'true' || tok === 'false' || tok === 'null')) {
      color = isLight ? '#c2410c' : '#fb923c';
    }

    if (color) {
      nodes.push(
        <span key={key++} style={{ color }}>
          {tok}
        </span>,
      );
    } else {
      nodes.push(tok);
    }
    lastIndex = match.index + tok.length;
  }

  if (lastIndex < code.length) {
    nodes.push(code.slice(lastIndex));
  }

  return nodes;
}
