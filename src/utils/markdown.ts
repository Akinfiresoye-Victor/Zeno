import { Marked } from 'marked';
import markedKatex from 'marked-katex-extension';

const SAFE_TAGS = new Set(
  'a p br hr h1 h2 h3 h4 h5 h6 ul ol li pre code blockquote em strong del table thead tbody tr th td img input span math semantics mrow mi mn mo mtext mfrac msqrt mroot msup msub msubsup munder mover munderover mtable mtr mtd mspace mpadded mphantom mstyle menclose mfenced mmultiscripts mprescripts none annotation mglyph'.split(' ')
);

const MATHML_TAGS = new Set(
  'math semantics mrow mi mn mo mtext mfrac msqrt mroot msup msub msubsup munder mover munderover mtable mtr mtd mspace mpadded mphantom mstyle menclose mfenced mmultiscripts mprescripts none annotation mglyph'.split(' ')
);
const MATHML_ENUM_ATTRIBUTES = new Set(
  'accent accentunder fence separator stretchy largeop movablelimits'.split(' ')
);
const MATHML_ENUM_VALUES = new Set(['true', 'false']);
const mathMarkdown = new Marked(markedKatex({
  throwOnError: false,
  output: 'mathml',
  nonStandard: true,
}));

const completedMarkdownBlocks = new Map<string, string>();
const MAX_CACHED_BLOCKS = 128;

function isSafeMathAttribute(name: string, value: string): boolean {
  if (name === 'xmlns') return value === 'http://www.w3.org/1998/Math/MathML';
  if (name === 'encoding') return value === 'application/x-tex';
  if (name === 'display') return value === 'inline' || value === 'block';
  if (name === 'mathcolor') return /^#[\da-f]{3,8}$/i.test(value);
  if (MATHML_ENUM_ATTRIBUTES.has(name)) return MATHML_ENUM_VALUES.has(value);
  if (['mathvariant', 'columnalign', 'rowalign', 'notation'].includes(name)) {
    return /^[a-z-]+$/i.test(value);
  }
  if (['width', 'height', 'depth', 'lspace', 'rspace', 'minsize', 'maxsize', 'rowspacing', 'columnspacing'].includes(name)) {
    return /^(?:-?\d+(?:\.\d+)?(?:em|ex|px|pt|pc|cm|mm|in)?|infinity)$/i.test(value);
  }
  return ['rowspan', 'columnspan', 'scriptlevel'].includes(name) && /^\d+$/.test(value);
}

export const sanitizeMarkdownHtml = (html: string): string => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  Array.from(doc.body.querySelectorAll('*')).forEach((el) => {
    const tag = el.tagName.toLowerCase();
    const isKatexSpan = tag === 'span' && ['katex', 'katex-display'].includes(el.getAttribute('class') || '');
    if (!SAFE_TAGS.has(tag) || (tag === 'span' && !isKatexSpan)) {
      if (['script', 'style', 'iframe', 'object', 'template'].includes(tag)) el.remove();
      else el.replaceWith(...Array.from(el.childNodes));
      return;
    }
    Array.from(el.attributes).forEach(({ name, value }) => {
      const ok =
        ['alt', 'title', 'class', 'align', 'start', 'checked', 'disabled'].includes(name) ||
        (name === 'type' && value === 'checkbox') ||
        (name === 'href' && /^(#|mailto:|https?:)/i.test(value)) ||
        (name === 'src' && /^data:image\//i.test(value)) ||
        (MATHML_TAGS.has(tag) && isSafeMathAttribute(name, value));
      if (!ok) el.removeAttribute(name);
    });
  });
  return doc.body.innerHTML;
};

export const renderMarkdown = (content: string): string => {
  return sanitizeMarkdownHtml(mathMarkdown.parse(content) as string);
};

function splitMarkdownBlocks(content: string): { complete: string[]; active: string } {
  const lines = content.split('\n');
  const complete: string[] = [];
  let block: string[] = [];
  let insideFence = false;
  let insideMathBlock = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) insideFence = !insideFence;
    if (/^\s*\$\$\s*$/.test(line)) insideMathBlock = !insideMathBlock;
    if (!line.trim() && !insideFence && !insideMathBlock && block.length > 0) {
      complete.push(block.join('\n'));
      block = [];
    } else {
      block.push(line);
    }
  }
  return { complete, active: block.join('\n') };
}

function renderMarkdownBlock(block: string): string {
  const cached = completedMarkdownBlocks.get(block);
  if (cached !== undefined) {
    completedMarkdownBlocks.delete(block);
    completedMarkdownBlocks.set(block, cached);
    return cached;
  }
  const rendered = sanitizeMarkdownHtml(mathMarkdown.parse(block) as string);
  completedMarkdownBlocks.set(block, rendered);
  if (completedMarkdownBlocks.size > MAX_CACHED_BLOCKS) {
    const oldest = completedMarkdownBlocks.keys().next().value;
    if (oldest !== undefined) completedMarkdownBlocks.delete(oldest);
  }
  return rendered;
}

export const renderStreamingMarkdown = (content: string): string => {
  const { complete, active } = splitMarkdownBlocks(content);
  const stableHtml = complete.map(renderMarkdownBlock).join('');
  return active ? stableHtml + renderMarkdownBlock(active) : stableHtml;
};
