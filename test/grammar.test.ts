import { describe, expect, it, beforeAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseRawGrammar, Registry, INITIAL, IToken, StateStack } from 'vscode-textmate';

const onig = require('vscode-oniguruma');

const baseGrammar = fs.readFileSync(path.join(process.cwd(), 'syntaxes/freemarker.tmLanguage.json'), 'utf8');
const injectionGrammar = fs.readFileSync(path.join(process.cwd(), 'syntaxes/freemarker.injection.tmLanguage.json'), 'utf8');

const stubHtml = JSON.stringify({
  scopeName: 'text.html.basic',
  patterns: [
    {
      name: 'meta.tag.html',
      begin: '(</?)([A-Za-z][\\w-]*)(?=[\\s>/])',
      beginCaptures: {
        '1': { name: 'punctuation.definition.tag.begin.html' },
        '2': { name: 'entity.name.tag.html' }
      },
      end: '(/?)(>)',
      endCaptures: {
        '1': { name: 'punctuation.definition.tag.end.html' },
        '2': { name: 'punctuation.definition.tag.end.html' }
      },
      patterns: [
        {
          name: 'string.quoted.double.html',
          begin: '"',
          beginCaptures: { '0': { name: 'punctuation.definition.string.begin.html' } },
          end: '"',
          endCaptures: { '0': { name: 'punctuation.definition.string.end.html' } },
          patterns: []
        }
      ]
    }
  ]
});

let registry: Registry;
let grammar: any;

beforeAll(async () => {
  const wasm = fs.readFileSync(path.join(process.cwd(), 'node_modules/vscode-oniguruma/release/onig.wasm'));
  await onig.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const sources: Record<string, string> = {
    'text.html.ftl': baseGrammar,
    'source.ftl.injection': injectionGrammar,
    'text.html.basic': stubHtml
  };
  registry = new Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (patterns: string[]) => new onig.OnigScanner(patterns),
      createOnigString: (s: string) => new onig.OnigString(s)
    }),
    loadGrammar: async (scopeName: string) => {
      const source = sources[scopeName];
      return source ? parseRawGrammar(source, `${scopeName}.json`) : null;
    },
    getInjections: (scopeName: string) => scopeName === 'text.html.ftl' ? ['source.ftl.injection'] : undefined
  });
  grammar = await registry.loadGrammar('text.html.ftl');
});

function tokenize(text: string): IToken[][] {
  let stack: StateStack = INITIAL;
  return text.split('\n').map(line => {
    const result = grammar.tokenizeLine(line, stack);
    stack = result.ruleStack;
    return result.tokens;
  });
}

function scopesOf(tokens: IToken[], text: string, needle: string): string[] {
  const offset = text.indexOf(needle);
  const token = tokens.find(t => offset >= t.startIndex && offset < t.endIndex);
  return token ? [...token.scopes] : [];
}

function allScopes(tokens: IToken[], text: string, needle: string): string[] {
  const start = text.indexOf(needle);
  const end = start + needle.length;
  return tokens.filter(t => t.endIndex > start && t.startIndex < end).flatMap(t => t.scopes);
}

describe('TextMate grammar', () => {
  it('highlights angle directives, comments, interpolation and built-ins', () => {
    const text = '<#-- note -->\n<#assign name = user.name?upper_case>\n${name} <#if (count > 0)>ok</#if>';
    const tokens = tokenize(text);
    expect(scopesOf(tokens[1], text.split('\n')[1], 'user.name').join(' ')).toContain('variable.other.ftl');
    expect(scopesOf(tokens[1], text.split('\n')[1], 'upper_case').join(' ')).toContain('support.function.builtin.ftl');
    expect(scopesOf(tokens[2], text.split('\n')[2], 'name').join(' ')).toContain('meta.interpolation.dollar.ftl');
    // The `>` inside parentheses is an operator, not the end of the tag.
    const line = text.split('\n')[2];
    expect(scopesOf(tokens[2], line, '> 0').join(' ')).toContain('keyword.operator.ftl');
    expect(allScopes(tokens[2], line, '</#if>').join(' ')).toContain('entity.name.tag.directive.ftl');
    expect(tokens[0].some(t => t.scopes.includes('comment.block.ftl'))).toBe(true);
  });

  it('highlights square tags, comments and square interpolation', () => {
    const text = '[#-- note --]\n[#if square][=value?html][/#if]';
    const tokens = tokenize(text);
    const line = text.split('\n')[1];
    expect(tokens[0].some(t => t.scopes.includes('comment.block.ftl'))).toBe(true);
    expect(scopesOf(tokens[1], line, 'if').join(' ')).toContain('entity.name.tag.directive.ftl');
    expect(scopesOf(tokens[1], line, 'value').join(' ')).toContain('meta.interpolation.square.ftl');
    expect(scopesOf(tokens[1], line, 'html').join(' ')).toContain('support.function.builtin.ftl');
    expect(allScopes(tokens[1], line, '[/#if]').join(' ')).toContain('entity.name.tag.directive.ftl');
  });

  it('highlights macro calls and macro definitions', () => {
    const text = '<#macro card title><#nested></#macro>\n<@ui.card title="x">oi</@ui.card>';
    const tokens = tokenize(text);
    expect(scopesOf(tokens[0], text.split('\n')[0], 'macro').join(' ')).toContain('entity.name.tag.directive.ftl');
    const line = text.split('\n')[1];
    expect(scopesOf(tokens[1], line, 'ui.card').join(' ')).toContain('entity.name.function.macro.ftl');
    expect(scopesOf(tokens[1], line, 'oi')).toEqual(['text.html.ftl']);
    expect(tokens[1].filter(t => t.scopes.includes('entity.name.function.macro.ftl')).length).toBeGreaterThanOrEqual(2);
  });

  it('injects FTL interpolation inside HTML attribute strings', () => {
    const text = '<a href="${user.profileUrl}" class="btn">${user.name?upper_case}</a>\n<li class="[=user.name?upper_case]">x</li>';
    const tokens = tokenize(text);
    const first = text.split('\n')[0];
    const hrefScopes = scopesOf(tokens[0], first, 'profileUrl').join(' ');
    expect(hrefScopes).toContain('string.quoted.double.html');
    expect(hrefScopes).toContain('meta.interpolation.dollar.ftl');
    expect(hrefScopes).toContain('variable.other.ftl');
    const second = text.split('\n')[1];
    const squareScopes = scopesOf(tokens[1], second, 'user.name').join(' ');
    expect(squareScopes).toContain('string.quoted.double.html');
    expect(squareScopes).toContain('meta.interpolation.square.ftl');
  });

  it('does not interpret FTL inside noparse', () => {
    const text = '<#noparse>${notAnExpression}<#if x></#noparse>\n${real}';
    const tokens = tokenize(text);
    const first = text.split('\n')[0];
    expect(scopesOf(tokens[0], first, 'notAnExpression').join(' ')).not.toContain('meta.interpolation');
    expect(scopesOf(tokens[1], text.split('\n')[1], 'real').join(' ')).toContain('meta.interpolation.dollar.ftl');
  });
});
