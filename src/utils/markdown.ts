const SAFE_TAGS = new Set(
  'a p br hr h1 h2 h3 h4 h5 h6 ul ol li pre code blockquote em strong del table thead tbody tr th td img input'.split(' ')
);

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
