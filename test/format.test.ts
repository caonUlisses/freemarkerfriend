import { describe, expect, it } from 'vitest';
import { DEFAULT_SYNTAX_SETTINGS, SyntaxSettings } from '../src/core/syntax';
import { FormatOptions, formatTemplate } from '../src/core/format';

const OPTIONS: FormatOptions = { tabSize: 2, insertSpaces: true };

function format(
  text: string,
  options: Partial<FormatOptions> = {},
  settings: SyntaxSettings = DEFAULT_SYNTAX_SETTINGS
): string {
  const edit = formatTemplate(text, settings, { ...OPTIONS, ...options });
  if (!edit) return text;
  return text.slice(0, edit.start) + edit.newText + text.slice(edit.end);
}

describe('FreeMarker formatter', () => {
  it('indents FreeMarker blocks and nested HTML elements', () => {
    const input = [
      '<div>',
      '<#if user.active>',
      '<p>Hello ${user.name}</p>',
      '<#else>',
      '<p>Inactive</p>',
      '</#if>',
      '</div>',
      ''
    ].join('\n');
    const expected = [
      '<div>',
      '  <#if user.active>',
      '    <p>Hello ${user.name}</p>',
      '  <#else>',
      '    <p>Inactive</p>',
      '  </#if>',
      '</div>',
      ''
    ].join('\n');
    expect(format(input)).toBe(expected);
  });

  it('preserves square-bracket tag syntax and indents directives', () => {
    const input = [
      '[#ftl]',
      '<ul>',
      '[#list users as user]',
      '<li>[=user.name]</li>',
      '[/#list]',
      '</ul>',
      ''
    ].join('\n');
    const expected = [
      '[#ftl]',
      '<ul>',
      '  [#list users as user]',
      '    <li>[=user.name]</li>',
      '  [/#list]',
      '</ul>',
      ''
    ].join('\n');
    const settings: SyntaxSettings = { tagSyntax: 'square', interpolationSyntax: 'square' };
    expect(format(input, {}, settings)).toBe(expected);
  });

  it('handles macros, macro calls with bodies and middle directives', () => {
    const input = [
      '<#macro card title>',
      '<div class="card">',
      '<@body/>',
      '</div>',
      '</#macro>',
      '<@card title="Example">',
      '<span>${title}</span>',
      '</@card>',
      ''
    ].join('\n');
    const expected = [
      '<#macro card title>',
      '  <div class="card">',
      '    <@body/>',
      '  </div>',
      '</#macro>',
      '<@card title="Example">',
      '  <span>${title}</span>',
      '</@card>',
      ''
    ].join('\n');
    expect(format(input)).toBe(expected);
  });

  it('does not indent void or self-closing HTML elements', () => {
    const input = [
      '<form>',
      '<input type="text">',
      '<br>',
      '<img src="x" />',
      '<@ui.badge text="x"/>',
      '<p>Text <strong>bold</strong></p>',
      '</form>',
      ''
    ].join('\n');
    const expected = [
      '<form>',
      '  <input type="text">',
      '  <br>',
      '  <img src="x" />',
      '  <@ui.badge text="x"/>',
      '  <p>Text <strong>bold</strong></p>',
      '</form>',
      ''
    ].join('\n');
    expect(format(input)).toBe(expected);
  });

  it('supports omitted optional HTML end tags such as li and p', () => {
    const input = [
      '<ul>',
      '<li>one',
      '<li>two',
      '</ul>',
      '<p>first',
      '<div>block</div>',
      '<p>second</p>',
      ''
    ].join('\n');
    const expected = [
      '<ul>',
      '  <li>one',
      '  <li>two',
      '</ul>',
      '<p>first',
      '<div>block</div>',
      '<p>second</p>',
      ''
    ].join('\n');
    expect(format(input)).toBe(expected);
  });

  it('preserves whitespace inside pre, textarea, script and style', () => {
    const input = [
      '<div>',
      '<pre>',
      '  keep',
      '    this',
      '</pre>',
      '<script>',
      'const x = 1;',
      '  if (x) {}',
      '</script>',
      '</div>',
      ''
    ].join('\n');
    const expected = [
      '<div>',
      '  <pre>',
      '  keep',
      '    this',
      '  </pre>',
      '  <script>',
      'const x = 1;',
      '  if (x) {}',
      '  </script>',
      '</div>',
      ''
    ].join('\n');
    expect(format(input)).toBe(expected);
  });

  it('does not reformat content inside noparse', () => {
    const input = [
      '<div>',
      '<#noparse>',
      '<#if x>',
      '${y}',
      '</#if>',
      '</#noparse>',
      '</div>',
      ''
    ].join('\n');
    const expected = [
      '<div>',
      '  <#noparse>',
      '<#if x>',
      '${y}',
      '</#if>',
      '  </#noparse>',
      '</div>',
      ''
    ].join('\n');
    expect(format(input)).toBe(expected);
  });

  it('ignores tags inside HTML and FTL comments while indenting comment lines', () => {
    const input = [
      '<div>',
      '<!--',
      '<#if x>',
      '-->',
      '<#--',
      '  note',
      '-->',
      '<p>ok</p>',
      '</div>',
      ''
    ].join('\n');
    const expected = [
      '<div>',
      '  <!--',
      '<#if x>',
      '-->',
      '  <#--',
      '  note',
      '-->',
      '  <p>ok</p>',
      '</div>',
      ''
    ].join('\n');
    expect(format(input)).toBe(expected);
  });

  it('keeps continuation lines of multiline tags intact', () => {
    const input = [
      '<div>',
      '<#if user.active',
      '    && user.verified>',
      '<p>ok</p>',
      '</#if>',
      '</div>',
      ''
    ].join('\n');
    const expected = [
      '<div>',
      '  <#if user.active',
      '    && user.verified>',
      '    <p>ok</p>',
      '  </#if>',
      '</div>',
      ''
    ].join('\n');
    expect(format(input)).toBe(expected);
  });

  it('handles FTL directives inside HTML attributes', () => {
    const input = [
      '<div class="<#if active>active</#if>">',
      '<p>Hi</p>',
      '</div>',
      ''
    ].join('\n');
    const expected = [
      '<div class="<#if active>active</#if>">',
      '  <p>Hi</p>',
      '</div>',
      ''
    ].join('\n');
    expect(format(input)).toBe(expected);
  });

  it('respects tabs, CRLF and the final newline', () => {
    const input = '<div>\r\n<#if x>\r\n<p>a</p>\r\n</#if>\r\n</div>\r\n';
    const expected = '<div>\r\n\t<#if x>\r\n\t\t<p>a</p>\r\n\t</#if>\r\n</div>\r\n';
    expect(format(input, { insertSpaces: false, tabSize: 2 })).toBe(expected);
  });

  it('is idempotent', () => {
    const input = '<div>\n<#list items as item>\n<p>${item}</p>\n</#list>\n</div>\n';
    const once = format(input);
    expect(format(once)).toBe(once);
  });

  it('returns no edit for already formatted text', () => {
    const text = '<div>\n  <p>ok</p>\n</div>\n';
    expect(formatTemplate(text, DEFAULT_SYNTAX_SETTINGS, OPTIONS)).toBeUndefined();
  });

  it('formats only selected lines with range formatting', () => {
    const input = [
      '<div>',
      '<#if x>',
      '<p>a</p>',
      '</#if>',
      '</div>',
      ''
    ].join('\n');
    const expected = [
      '<div>',
      '<#if x>',
      '    <p>a</p>',
      '</#if>',
      '</div>',
      ''
    ].join('\n');
    expect(format(input, { range: { startLine: 2, endLine: 2 } })).toBe(expected);
  });

  it('can disable HTML indentation and keep FTL indentation', () => {
    const input = '<div>\n<#if x>\n<p>a</p>\n</#if>\n</div>\n';
    const expected = '<div>\n<#if x>\n  <p>a</p>\n</#if>\n</div>\n';
    expect(format(input, { indentHtml: false })).toBe(expected);
  });

  it('does not corrupt incomplete tags while typing', () => {
    const input = '<div>\n<#if user.active\n<p>Hello</p>\n';
    const output = format(input);
    expect(output).toContain('<#if user.active');
    expect(output).toContain('<p>Hello</p>');
    expect(output).toContain('<div>');
  });
});
