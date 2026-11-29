import { Marked } from './vendor/marked.mjs';
import createDOMPurify from './vendor/dompurify.mjs';
import { safeSourceURL } from './research-core.js';
import { configureResearchLink } from './research-links.js?v=20260928-1';
import { attachImageRecovery } from './research-media.js?v=20260928-1';

const containerOpening = /^( {0,3})<(callout|details|columns|column|synced_block(?:_reference)?)(?:[ \t]+[^\n]*?)?>[ \t]*\n/;
const containerStart = new RegExp(containerOpening.source, 'm');

function readNotionContainer(source) {
  const opening = containerOpening.exec(source);
  if (!opening) return;
  const [, indent, tag] = opening;
  const start = opening[0].length;
  const sameTag = new RegExp('^\\s*<(/?)' + tag + '(?:[ \\t]+[^\\n]*?)?>[ \\t]*$');
  let end = source.length, rawEnd = end, depth = 1, fence;
  for (let offset = start; offset < source.length;) {
    const newline = source.indexOf('\n', offset);
    const next = newline < 0 ? source.length : newline + 1;
    const line = source.slice(offset, newline < 0 ? next : newline);
    const fenceLine = /^[ \t]*(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (fenceLine && fenceLine[1][0] === fence[0] && fenceLine[1].length >= fence.length && !fenceLine[2].trim()) fence = undefined;
    } else if (fenceLine) {
      fence = fenceLine[1];
    } else {
      const boundary = sameTag.exec(line);
      if (boundary) {
        depth += boundary[1] ? -1 : 1;
        if (depth === 0) { end = offset; rawEnd = next; break; }
      }
    }
    offset = next;
  }
  // Notion adds one level of indentation inside a container, including on nested blocks.
  const body = source.slice(start, end).replace(new RegExp('^' + indent + '(?:\\t| {4})', 'gm'), '');
  return { tag, body, raw: source.slice(0, rawEnd) };
}

function createParser(document) {
  const parser = new Marked({ breaks: true, gfm: true });
  parser.use({ extensions: [
  { name: 'notionEmptyBlock', level: 'block', start: text => text.indexOf('<empty-block'),
    tokenizer(text) { const match = /^<empty-block\s*\/>\s*(?:\n|$)/.exec(text); if (match) return {type:'notionEmptyBlock',raw:match[0]}; },
    renderer() { return '\n'; } },
  { name: 'notionContainer', level: 'block', start: text => text.search(containerStart),
    tokenizer(text) {
      const container = readNotionContainer(text);
      if (!container) return;
      const { tag, raw, body } = container;
      const summary = tag === 'details' && /^[ \t]*<summary>([\s\S]*?)<\/summary>[ \t]*(?:\n|$)/.exec(body);
      return {
        type: 'notionContainer', tag, raw,
        summary: summary ? this.lexer.inline(summary[1]) : null,
        tokens: this.lexer.blockTokens(summary ? body.slice(summary[0].length) : body)
      };
    },
    renderer(token) {
      const body = this.parser.parse(token.tokens);
      if (token.tag === 'callout') return '<aside>' + body + '</aside>\n';
      if (token.tag === 'details' && token.summary) {
        return '<details><summary>' + this.parser.parseInline(token.summary) + '</summary>' + body + '</details>\n';
      }
      return body;
    } },
  { name: 'notionTable', level: 'block', start: text => text.indexOf('<table'),
    tokenizer(text) { const match = /^<table\b[^>]*>[\s\S]*?<\/table>\s*\n?/.exec(text); if (match) return {type:'notionTable',raw:match[0]}; },
    renderer(token) {
      // Notion embeds markdown inside HTML cells. Parse in an inert template,
      // then sanitize the complete rendered result before inserting it.
      const template = document.createElement('template'); template.innerHTML = token.raw;
      for (const cell of template.content.querySelectorAll('td,th')) cell.innerHTML = parser.parseInline(cell.innerHTML);
      return template.innerHTML + '\n';
    } },
  { name: 'notionAttributes', level: 'inline', start: text => text.indexOf('{'),
    tokenizer(text) { const match = /^\{(?:(?:color="[a-z_]+"|toggle="true")\s*)+\}/.exec(text); if (match) return {type:'notionAttributes',raw:match[0]}; },
    renderer() { return ''; } },
  { name: 'notionStrong', level: 'inline',
    tokenizer(text) {
      const match = /^\*\*((?:\\[^\n]|[^*\\\n])+?)\*\*/.exec(text);
      if (!match || match[1] === match[1].trim()) return;
      const inner = match[1].trim();
      return { type: 'notionStrong', raw: match[0], tokens: this.lexer.inlineTokens(inner),
        before: match[1].slice(0, match[1].length - match[1].trimStart().length),
        after: inner ? match[1].slice(match[1].trimEnd().length) : '' };
    },
    renderer(token) {
      const inner = this.parser.parseInline(token.tokens);
      return token.before + (inner ? '<strong>' + inner + '</strong>' : '') + token.after;
    } }
] });
  return parser;
}

export function renderNotionMarkdown(markdown, document, links) {
  const fragment = createDOMPurify(document.defaultView).sanitize(createParser(document).parse(markdown), {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ['p','br','strong','em','del','s','code','pre','blockquote','aside','ul','ol','li','h1','h2','h3','h4','h5','h6','a','img','table','thead','tbody','tr','td','th','hr','details','summary','page','mention-page','file','pdf','video','audio'],
    ALLOWED_ATTR: ['href','src','alt','title','colspan','rowspan','start','url'],
    ALLOW_DATA_ATTR: false
  });
  for (const page of fragment.querySelectorAll('page,mention-page,file,pdf,video,audio')) {
    const link = document.createElement('a'), url = page.getAttribute('url') || page.getAttribute('src');
    link.textContent = page.textContent || '첨부 자료'; if (url) link.href = url; page.replaceWith(link);
  }
  for (const link of fragment.querySelectorAll('a')) {
    if (links) { configureResearchLink(link, links); continue; }
    const url = safeSourceURL(link.getAttribute('href'));
    if (url) { link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; }
    else link.removeAttribute('href');
  }
  for (const image of fragment.querySelectorAll('img')) {
    const url = safeSourceURL(image.getAttribute('src'));
    if (!url) { image.remove(); continue; }
    image.src = url; image.loading = 'lazy'; image.referrerPolicy = 'no-referrer';
    attachImageRecovery(image, links?.refreshImage);
  }
  return fragment;
}
