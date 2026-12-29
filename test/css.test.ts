import { describe, expect, it } from 'vitest';
import { extractCssClasses, extractCssImports } from '../src/core/css';
import { extractStylesheetHrefs, htmlClassContextAt } from '../src/core/html';
import { TemplateRepository } from '../src/core/repository';
import { getCompletions } from '../src/core/completion';
import { parseTemplate } from '../src/core/parser';

const CSS = `/* .ignored { color: red; } */
.btn { color: red; }
.btn-primary:hover,
.btn:focus { color: blue; }
.card .card-title { background: url("fake.class.png"); }
@media (min-width: 600px) {
  .mobile-only { display: none; }
}
.quote::before { content: ".not-a-class"; }
`;

describe('CSS class extraction', () => {
  it('extracts unique class selectors from rules, selector lists and media queries', () => {
    const classes = extractCssClasses(CSS, '/static/css/app.css');
    expect(classes.map(c => c.name)).toEqual([
      'btn', 'btn-primary', 'card', 'card-title', 'mobile-only', 'quote'
    ]);
    expect(classes[0].filePath).toBe('/static/css/app.css');
    expect(classes.find(c => c.name === 'mobile-only')!.line).toBe(7);
  });

  it('extracts @import targets from strings and url() while ignoring comments, strings and nested blocks', () => {
    const css = [
      '@charset "utf-8";',
      '@import "base/reset.css";',
      "@import url('./theme.css') screen and (min-width: 600px);",
      '@import url(components/buttons.css);',
      '/* @import "ignored-comment.css"; */',
      '.content::before { content: "@import \'ignored-string.css\'"; }',
      '@media (min-width: 600px) { @import "ignored-nested.css"; }'
    ].join('\n');
    expect(extractCssImports(css)).toEqual([
      'base/reset.css',
      './theme.css',
      'components/buttons.css'
    ]);
  });

  it('extracts stylesheet links ignoring comments and non-stylesheet links', () => {
    const template = [
      '<!-- <link rel="stylesheet" href="/ignored-comment.css"> -->',
      '<#-- <link rel="stylesheet" href="/ignored-ftl.css"> -->',
      '<link href="/css/app.css" rel="stylesheet">',
      "<link rel='preload stylesheet' href='css/extra.css'>",
      '<link rel="icon" href="/favicon.ico">',
      '<link rel="stylesheet" href="${dynamicHref}">'
    ].join('\n');
    expect(extractStylesheetHrefs(template)).toEqual([
      '/css/app.css',
      'css/extra.css',
      '${dynamicHref}'
    ]);
  });
});

function contextAt(marked: string) {
  const offset = marked.indexOf('|');
  const text = marked.replace('|', '');
  return htmlClassContextAt(text, offset, parseTemplate(text));
}

describe('HTML class attribute context', () => {
  it('finds the current token inside double and single quoted class attributes', () => {
    const double = '<div class="btn btn-|">x</div>';
    const ctx = contextAt(double);
    expect(ctx).toBeDefined();
    expect(double.replace('|', '').slice(ctx!.replaceStart, ctx!.replaceEnd)).toBe('btn-');

    const single = "<span class='a card-| shadow'></span>";
    const sctx = contextAt(single);
    expect(sctx).toBeDefined();
    expect(single.replace('|', '').slice(sctx!.replaceStart, sctx!.replaceEnd)).toBe('card-');
  });

  it('works with unclosed tags and interpolations around the class token', () => {
    const unclosed = '<div class="btn |';
    const uctx = contextAt(unclosed);
    expect(uctx).toBeDefined();
    expect(uctx!.replaceStart).toBe(uctx!.replaceEnd);

    const withInterpolation = '<div class="btn ${kind} card-|">';
    const ictx = contextAt(withInterpolation);
    expect(ictx).toBeDefined();
    expect(withInterpolation.replace('|', '').slice(ictx!.replaceStart, ictx!.replaceEnd)).toBe('card-');
  });

  it('returns no class context for other attributes, text or HTML comments', () => {
    expect(contextAt('<div title="btn-|">')).toBeUndefined();
    expect(contextAt('plain btn-| text')).toBeUndefined();
    expect(contextAt('<!-- <div class="btn-|"> -->')).toBeUndefined();
  });
});

describe('CSS class completion', () => {
  const ROOT = '/ws/templates';
  const classes = [
    { name: 'btn', filePath: '/ws/static/css/app.css', line: 1 },
    { name: 'btn-primary', filePath: '/ws/static/css/app.css', line: 2 }
  ];
  function complete(marked: string) {
    const offset = marked.indexOf('|');
    const text = marked.replace('|', '');
    const file = `${ROOT}/page.ftl`;
    const repo = new TemplateRepository(new Map([[file, text]]), { templateRoots: [ROOT] });
    return getCompletions(text, offset, file, {
      repository: repo,
      cssClassesForTemplate: () => classes
    });
  }

  it('suggests CSS classes and replaces only the current token', () => {
    const marked = '<div class="btn btn-| shadow"></div>';
    const items = complete(marked);
    expect(items.map(item => item.label)).toEqual(['btn', 'btn-primary']);
    expect(items[0].kind).toBe('cssClass');
    expect(items[0].detail).toContain('app.css');
    const text = marked.replace('|', '');
    expect(text.slice(items[0].replaceStart, items[0].replaceEnd)).toBe('btn-');
  });

  it('does not interfere with FreeMarker completion inside interpolations', () => {
    const marked = '<#assign name="x">\n<div class="${na|}"></div>';
    const items = complete(marked);
    expect(items.map(item => item.label)).toContain('name');
    expect(items.some(item => item.kind === 'cssClass')).toBe(false);
  });

  it('does not suggest CSS classes outside a class attribute', () => {
    expect(complete('<div title="btn-|"></div>')).toEqual([]);
  });
});
