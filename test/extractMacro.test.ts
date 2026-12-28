import { describe, expect, it } from 'vitest';
import { DEFAULT_SYNTAX_SETTINGS, SyntaxSettings } from '../src/core/syntax';
import {
  ExtractMacroOptions,
  ExtractMacroResult,
  canExtractMacro,
  extractMacro
} from '../src/core/extractMacro';

const OPTIONS: ExtractMacroOptions = { tabSize: 2, insertSpaces: true };

function applyResult(input: string, result: ExtractMacroResult): string {
  if (!result.ok) throw new Error(result.error);
  let output = input;
  for (const edit of [...result.edits].sort((a, b) => b.start - a.start)) {
    output = output.slice(0, edit.start) + edit.newText + output.slice(edit.end);
  }
  return output;
}

function extract(
  input: string,
  snippet: string,
  name = 'extractedMacro',
  options: ExtractMacroOptions = OPTIONS,
  settings: SyntaxSettings = DEFAULT_SYNTAX_SETTINGS
): string {
  const start = input.indexOf(snippet);
  expect(start).toBeGreaterThanOrEqual(0);
  const result = extractMacro(input, settings, { start, end: start + snippet.length }, name, options);
  return applyResult(input, result);
}

describe('Extract macro refactoring', () => {
  it('moves a selected block into a macro at the top and replaces it with a call', () => {
    const input = '<div>\n  <p>Hello</p>\n  <p>Bye</p>\n</div>\n';
    const snippet = '  <p>Hello</p>\n  <p>Bye</p>';
    const expected = [
      '<#macro siteBlock>',
      '  <p>Hello</p>',
      '  <p>Bye</p>',
      '</#macro>',
      '',
      '<div>',
      '  <@siteBlock/>',
      '</div>',
      ''
    ].join('\n');
    expect(extract(input, snippet, 'siteBlock')).toBe(expected);
  });

  it('inserts the macro after imports and passes loop variables as parameters', () => {
    const input = [
      '<#ftl>',
      '<#import "ui.ftl" as ui>',
      '<ul>',
      '<#list users as user>',
      '  <li>${user.name}</li>',
      '</#list>',
      '</ul>',
      ''
    ].join('\n');
    const snippet = '  <li>${user.name}</li>';
    const expected = [
      '<#ftl>',
      '<#import "ui.ftl" as ui>',
      '',
      '<#macro userRow user>',
      '  <li>${user.name}</li>',
      '</#macro>',
      '',
      '<ul>',
      '<#list users as user>',
      '  <@userRow user=user/>',
      '</#list>',
      '</ul>',
      ''
    ].join('\n');
    expect(extract(input, snippet, 'userRow')).toBe(expected);
  });

  it('preserves square-bracket tag syntax', () => {
    const input = [
      '[#ftl]',
      '<ul>',
      '[#list users as user]',
      '  <li>[=user.name]</li>',
      '[/#list]',
      '</ul>',
      ''
    ].join('\n');
    const snippet = '  <li>[=user.name]</li>';
    const expected = [
      '[#ftl]',
      '',
      '[#macro userRow user]',
      '  <li>[=user.name]</li>',
      '[/#macro]',
      '',
      '<ul>',
      '[#list users as user]',
      '  [@userRow user=user/]',
      '[/#list]',
      '</ul>',
      ''
    ].join('\n');
    const settings: SyntaxSettings = { tagSyntax: 'square', interpolationSyntax: 'square' };
    expect(extract(input, snippet, 'userRow', OPTIONS, settings)).toBe(expected);
  });

  it('captures outer macro parameters and local variables', () => {
    const input = [
      '<#macro row user>',
      '  <#local label = user.name>',
      '  <div>',
      '    ${label} - ${user.email}',
      '  </div>',
      '</#macro>',
      ''
    ].join('\n');
    const snippet = [
      '  <div>',
      '    ${label} - ${user.email}',
      '  </div>'
    ].join('\n');
    const expected = [
      '<#macro extracted label user>',
      '  <div>',
      '    ${label} - ${user.email}',
      '  </div>',
      '</#macro>',
      '',
      '<#macro row user>',
      '  <#local label = user.name>',
      '  <@extracted label=label user=user/>',
      '</#macro>',
      ''
    ].join('\n');
    expect(extract(input, snippet, 'extracted')).toBe(expected);
  });

  it('supports extracting an inline selection', () => {
    const input = '<p>Hello world</p>\n';
    const expected = [
      '<#macro word>',
      '  Hello',
      '</#macro>',
      '',
      '<p><@word/> world</p>',
      ''
    ].join('\n');
    expect(extract(input, 'Hello', 'word')).toBe(expected);
  });

  it('uses tabs when configured', () => {
    const input = '<div>\n  <p>Hi</p>\n</div>\n';
    const expected = [
      '<#macro block>',
      '\t<p>Hi</p>',
      '</#macro>',
      '',
      '<div>',
      '  <@block/>',
      '</div>',
      ''
    ].join('\n');
    expect(extract(input, '  <p>Hi</p>', 'block', { tabSize: 2, insertSpaces: false })).toBe(expected);
  });

  it('validates names, collisions and unsafe selections', () => {
    const input = '<#macro existing>X</#macro>\n<#if user>\n  <p>${user.name}</p>\n</#if>\n';
    const settings = DEFAULT_SYNTAX_SETTINGS;
    const selectBlock = {
      start: input.indexOf('  <p>${user.name}</p>'),
      end: input.indexOf('  <p>${user.name}</p>') + '  <p>${user.name}</p>'.length
    };

    const invalidName = extractMacro(input, settings, selectBlock, '1 bad', OPTIONS);
    expect(invalidName.ok).toBe(false);

    const collision = extractMacro(input, settings, selectBlock, 'existing', OPTIONS);
    expect(collision.ok).toBe(false);

    const insideInterpolation = input.indexOf('user.name') + 2;
    expect(canExtractMacro(input, settings, { start: insideInterpolation, end: insideInterpolation + 4 }).ok).toBe(false);

    const openStart = input.indexOf('<#if user>');
    const cutBlock = { start: openStart, end: input.indexOf('</#if>') };
    expect(canExtractMacro(input, settings, cutBlock).ok).toBe(false);

    const empty = { start: 0, end: 0 };
    expect(canExtractMacro(input, settings, empty).ok).toBe(false);

    const nestedInput = '<#macro outer><#nested></#macro>\n';
    const nestedStart = nestedInput.indexOf('<#nested>');
    expect(canExtractMacro(nestedInput, settings, {
      start: nestedStart,
      end: nestedStart + '<#nested>'.length
    }).ok).toBe(false);

    const headerInput = '<#ftl>\n<#import "ui.ftl" as ui>\n<div>Hi</div>\n';
    const headerStart = headerInput.indexOf('<#ftl>');
    const headerEnd = headerInput.indexOf('<div>') + '<div>'.length;
    expect(canExtractMacro(headerInput, settings, { start: headerStart, end: headerEnd }).ok).toBe(false);
  });
});
