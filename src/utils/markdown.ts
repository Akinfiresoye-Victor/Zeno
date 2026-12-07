import { marked } from 'marked';

const SAFE_TAGS = new Set(
  'a p br hr h1 h2 h3 h4 h5 h6 ul ol li pre code blockquote em strong del table thead tbody tr th td img input'.split(' ')
);

const completedMarkdownBlocks = new Map<string, string>();
const MAX_CACHED_BLOCKS = 128;

export const sanitizeMarkdownHtml = (html: string): string => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  Array.from(doc.body.querySelectorAll('*')).forEach((el) => {
    const tag = el.tagName.toLowerCase();
    if (!SAFE_TAGS.has(tag)) {
      if (['script', 'style', 'iframe', 'object', 'template'].includes(tag)) el.remove();
      else el.replaceWith(...Array.from(el.childNodes));
      return;
    }
    Array.from(el.attributes).forEach(({ name, value }) => {
      const ok =
        ['alt', 'title', 'class', 'align', 'start', 'checked', 'disabled'].includes(name) ||
        (name === 'type' && value === 'checkbox') ||
        (name === 'href' && /^(#|mailto:|https?:)/i.test(value)) ||
        (name === 'src' && /^data:image\//i.test(value));
      if (!ok) el.removeAttribute(name);
    });
  });
  return doc.body.innerHTML;
};

function splitMarkdownBlocks(content: string): { complete: string[]; active: string } {
  const lines = content.split('\n');
  const complete: string[] = [];
  let block: string[] = [];
  let insideFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) insideFence = !insideFence;
    if (!line.trim() && !insideFence && block.length > 0) {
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
  const rendered = sanitizeMarkdownHtml(marked.parse(block) as string);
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
