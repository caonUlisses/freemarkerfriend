import { describe, expect, it } from 'vitest';
import { getDefinitions } from '../src/core/definitions';
import { TemplateRepository } from '../src/core/repository';

const ROOT = '/ws/templates';
const PAGE = `${ROOT}/company/signup.ftl`;
const COMPONENTS = `${ROOT}/components/components.ftl`;
const LAYOUT = `${ROOT}/layout/signup.ftl`;
const ICONS = `${ROOT}/fragments/icons.ftl`;

function makeRepo(files: Record<string, string>) {
  const map = new Map<string, string>();
  for (const [rel, text] of Object.entries(files)) map.set(`${ROOT}/${rel}`, text);
  return new TemplateRepository(map, { templateRoots: [ROOT] });
}

const baseFiles = {
  'layout/signup.ftl': `<#macro application title>\n  <#nested>\n</#macro>`,
  'components/icons.ftl': `<#macro close>x</#macro>\n<#macro check>x</#macro>`,
  'components/components.ftl': `<#import "icons.ftl" as icons>\n<#macro form action title>\n  <#nested>\n</#macro>\n<#macro formField fieldName entity label attributes="">\n  <input name="\${fieldName}">\n</#macro>\n<#macro dup>first</#macro>\n<#macro dup>second</#macro>`,
  'company/signup.ftl': `<#import "../layout/signup.ftl" as layout>
<#import "../components/components.ftl" as components>
<@layout.application title="Nova empresa">
  <@components.form action="company" title="Register your company">
    <@components.formField fieldName="taxId" entity="company" label="CPF/CNPJ" />
  </@components.form>
</@layout.application>
<#macro local>Local</#macro>
<@local/>
<@components.dup/>`
};

function occurrences(text: string, needle: string): number[] {
  const result: number[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(needle, from);
    if (at === -1) break;
    result.push(at);
    from = at + 1;
  }
  return result;
}

function defAt(
  repo: TemplateRepository,
  file: string,
  marker: string,
  occurrence = 0,
  cursorInMarker = marker.length
) {
  const text = repo.getText(file)!;
  const at = occurrences(text, marker)[occurrence];
  if (at === undefined) throw new Error(`marker not found: ${marker}`);
  return getDefinitions(text, at + cursorInMarker, file, { repository: repo });
}

function nameRangeText(repo: TemplateRepository, file: string, range: { start: number; end: number }) {
  return repo.getText(file)!.slice(range.start, range.end);
}

describe('go to definition: macros and imports', () => {
  it('goes from the <@components.form> call to the macro in components.ftl', () => {
    const repo = makeRepo(baseFiles);
    const def = defAt(repo, PAGE, '<@components.form');
    expect(def).toBeDefined();
    expect(def!.filePath).toBe(COMPONENTS);
    expect(def!.kind).toBe('macro');
    expect(nameRangeText(repo, COMPONENTS, def!.targetSelectionRange)).toBe('form');
    expect(nameRangeText(repo, PAGE, def!.originSelectionRange)).toBe('form');
    const targetLine = repo.getText(COMPONENTS)!.slice(def!.targetSelectionRange.start);
    expect(targetLine.startsWith('form action title>')).toBe(true);
    // targetRange covers the opening tag <#macro form ...>, not the body.
    expect(nameRangeText(repo, COMPONENTS, def!.targetRange)).toBe('<#macro form action title>');
  });

  it('works for other macros, closing tags and self-closing calls', () => {
    const repo = makeRepo(baseFiles);
    const field = defAt(repo, PAGE, '<@components.formField');
    expect(field!.filePath).toBe(COMPONENTS);
    expect(nameRangeText(repo, COMPONENTS, field!.targetSelectionRange)).toBe('formField');
    expect(nameRangeText(repo, COMPONENTS, field!.targetRange)).toBe('<#macro formField fieldName entity label attributes="">');

    const closing = defAt(repo, PAGE, '</@components.form');
    expect(closing!.filePath).toBe(COMPONENTS);
    expect(nameRangeText(repo, COMPONENTS, closing!.targetSelectionRange)).toBe('form');
  });

  it('works for local macros', () => {
    const repo = makeRepo(baseFiles);
    const def = defAt(repo, PAGE, '<@local');
    expect(def).toBeDefined();
    expect(def!.filePath).toBe(PAGE);
    expect(nameRangeText(repo, PAGE, def!.targetSelectionRange)).toBe('local');
    expect(nameRangeText(repo, PAGE, def!.targetRange)).toBe('<#macro local>');
  });

  it('the last definition of a duplicate macro wins', () => {
    const repo = makeRepo(baseFiles);
    const def = defAt(repo, PAGE, '<@components.dup');
    expect(def!.filePath).toBe(COMPONENTS);
    const selectedAt = def!.targetSelectionRange.start;
    expect(repo.getText(COMPONENTS)!.slice(selectedAt, selectedAt + 40)).toContain('dup>second</#macro>');
  });

  it('on the namespace alias, goes to the corresponding #import directive', () => {
    const repo = makeRepo(baseFiles);
    const def = defAt(repo, PAGE, '<@components', 0, '<@components'.length);
    expect(def).toBeDefined();
    expect(def!.filePath).toBe(PAGE);
    expect(def!.kind).toBe('alias');
    expect(nameRangeText(repo, PAGE, def!.targetSelectionRange)).toBe('components');
    expect(nameRangeText(repo, PAGE, def!.targetRange)).toBe('<#import "../components/components.ftl" as components>');
    expect(nameRangeText(repo, PAGE, def!.originSelectionRange)).toBe('components');
  });

  it('on the #import path, opens the imported template', () => {
    const repo = makeRepo(baseFiles);
    const def = defAt(repo, PAGE, '../components/components.ftl', 0, '../components/components.ftl'.length);
    expect(def).toBeDefined();
    expect(def!.filePath).toBe(COMPONENTS);
    expect(def!.kind).toBe('import');
    expect(def!.targetRange).toEqual({ start: 0, end: 0 });
    expect(nameRangeText(repo, PAGE, def!.originSelectionRange)).toBe('../components/components.ftl');
  });

  it('on the alias declared in #import, opens the imported template', () => {
    const repo = makeRepo(baseFiles);
    const importLine = '<#import "../components/components.ftl" as components>';
    const aliasOffset = importLine.lastIndexOf('components') + 'components'.length;
    const def = defAt(repo, PAGE, importLine, 0, aliasOffset);
    expect(def!.filePath).toBe(COMPONENTS);
    expect(def!.kind).toBe('import');
  });

  it('supports square-bracket syntax, including closing tags', () => {
    const files = {
      ...baseFiles,
      'square.ftl': `[#ftl]\n[#import "components/components.ftl" as components]\n[@components.form action="x" title="y"]\n  body\n[/@components.form]\n`
    };
    const repo = makeRepo(files);
    const repoPath = `${ROOT}/square.ftl`;
    const open = defAt(repo, repoPath, '[@components.form');
    expect(open!.filePath).toBe(COMPONENTS);
    expect(nameRangeText(repo, COMPONENTS, open!.targetSelectionRange)).toBe('form');
    const close = defAt(repo, repoPath, '[/@components.form');
    expect(close!.filePath).toBe(COMPONENTS);
    expect(nameRangeText(repo, COMPONENTS, close!.targetSelectionRange)).toBe('form');

    const alias = defAt(repo, repoPath, '[@components', 0, '[@components'.length);
    expect(alias!.kind).toBe('alias');
    expect(alias!.filePath).toBe(repoPath);
  });
});

describe('go to definition: chained namespaces and redefinitions', () => {
  it('resolves macro and alias through nested namespaces', () => {
    const files = {
      'fragments/icons.ftl': `<#macro close>close</#macro>`,
      'fragments/ui.ftl': `<#import "icons.ftl" as icons>\n<#macro button>btn</#macro>`,
      'page.ftl': `<#import "fragments/ui.ftl" as ui>\n<@ui.icons.close/>`
    };
    const repo = makeRepo(files);
    const page = `${ROOT}/page.ftl`;
    const ui = `${ROOT}/fragments/ui.ftl`;
    const icons = ICONS;

    const macro = defAt(repo, page, '<@ui.icons.close');
    expect(macro!.filePath).toBe(icons);
    expect(nameRangeText(repo, icons, macro!.targetSelectionRange)).toBe('close');

    // Cursor on the "icons" segment: import declared in ui.ftl.
    const alias = defAt(repo, page, '<@ui.icons', 0, '<@ui.icons'.length);
    expect(alias).toBeDefined();
    expect(alias!.kind).toBe('alias');
    expect(alias!.filePath).toBe(ui);
    expect(nameRangeText(repo, ui, alias!.targetSelectionRange)).toBe('icons');
    expect(nameRangeText(repo, ui, alias!.targetRange)).toBe('<#import "icons.ftl" as icons>');

    // Cursor on the root alias "ui": import in the current file.
    const rootAlias = defAt(repo, page, '<@ui', 0, '<@ui'.length);
    expect(rootAlias!.kind).toBe('alias');
    expect(rootAlias!.filePath).toBe(page);
  });

  it('uses the alias in effect at the call position', () => {
    const files = {
      'one.ftl': `<#macro first>1</#macro>`,
      'two.ftl': `<#macro second>2</#macro>`,
      'page.ftl': `<#import "one.ftl" as lib>\n<@lib.first/>\n<#import "two.ftl" as lib>\n<@lib.second/>`
    };
    const repo = makeRepo(files);
    const page = `${ROOT}/page.ftl`;

    const first = defAt(repo, page, '<@lib.first');
    expect(first!.filePath).toBe(`${ROOT}/one.ftl`);
    const second = defAt(repo, page, '<@lib.second');
    expect(second!.filePath).toBe(`${ROOT}/two.ftl`);

    // The alias of the first call points to the first import.
    const firstAlias = defAt(repo, page, '<@lib', 0, '<@lib'.length);
    expect(firstAlias!.filePath).toBe(page);
    expect(repo.getText(page)!.slice(firstAlias!.targetRange.start, firstAlias!.targetRange.end)).toBe('<#import "one.ftl" as lib>');
    const secondAlias = defAt(repo, page, '<@lib', 1, '<@lib'.length);
    expect(repo.getText(page)!.slice(secondAlias!.targetRange.start, secondAlias!.targetRange.end)).toBe('<#import "two.ftl" as lib>');
  });
});

describe('go to definition: cases without a target', () => {
  it('returns no definition for built-in spring.ftl macros, but the alias points to the import', () => {
    const files = {
      'form.ftl': `<#import "/spring.ftl" as spring>\n<@spring.formInput "form.name"/>`
    };
    const repo = makeRepo(files);
    const page = `${ROOT}/form.ftl`;
    expect(defAt(repo, page, '<@spring.formInput')).toBeUndefined();
    const alias = defAt(repo, page, '<@spring', 0, '<@spring'.length);
    expect(alias!.kind).toBe('alias');
    expect(alias!.filePath).toBe(page);
  });

  it('returns no definition for arguments, unresolved imports or plain text', () => {
    const files = {
      'page.ftl': `<#import "missing.ftl" as missing>\n<@components.form action="company" title="x"/>\n<@missing.macro/>\n<p>text</p>`
    };
    const repo = makeRepo(files);
    const page = `${ROOT}/page.ftl`;
    const text = repo.getText(page)!;
    const actionOffset = text.indexOf('action="company"') + 3;
    expect(getDefinitions(text, actionOffset, page, { repository: repo })).toBeUndefined();
    const missingOffset = text.indexOf('<@missing.macro') + '<@missing.macro'.length;
    expect(getDefinitions(text, missingOffset, page, { repository: repo })).toBeUndefined();
    const textOffset = text.indexOf('<p>') + 1;
    expect(getDefinitions(text, textOffset, page, { repository: repo })).toBeUndefined();
  });

  it('ignores a redefined import alias that does not resolve the called name', () => {
    const files = {
      'one.ftl': `<#macro first>1</#macro>`,
      'page.ftl': `<#import "one.ftl" as lib>\n<@lib.first/>\n<#import "missing.ftl" as lib>\n<@lib.first/>`
    };
    const repo = makeRepo(files);
    const page = `${ROOT}/page.ftl`;
    expect(defAt(repo, page, '<@lib.first', 0)!.filePath).toBe(`${ROOT}/one.ftl`);
    // After the second import, the alias points to a missing template.
    expect(defAt(repo, page, '<@lib.first', 1)).toBeUndefined();
  });

describe('go to definition: macro named arguments', () => {
  it('goes from the argument name to the parameter in the macro definition', () => {
    const repo = makeRepo(baseFiles);
    const fieldName = defAt(repo, PAGE, '<@components.formField fieldName');
    expect(fieldName).toBeDefined();
    expect(fieldName!.kind).toBe('param');
    expect(fieldName!.filePath).toBe(COMPONENTS);
    expect(nameRangeText(repo, COMPONENTS, fieldName!.targetSelectionRange)).toBe('fieldName');
    expect(nameRangeText(repo, PAGE, fieldName!.originSelectionRange)).toBe('fieldName');
    expect(nameRangeText(repo, COMPONENTS, fieldName!.targetRange)).toBe('fieldName');

    const label = defAt(repo, PAGE, '<@components.formField fieldName="taxId" entity="company" label');
    expect(label!.kind).toBe('param');
    expect(nameRangeText(repo, COMPONENTS, label!.targetSelectionRange)).toBe('label');

    const action = defAt(repo, PAGE, '<@components.form action');
    expect(action!.kind).toBe('param');
    expect(action!.filePath).toBe(COMPONENTS);
    expect(nameRangeText(repo, COMPONENTS, action!.targetSelectionRange)).toBe('action');
  });

  it('works for local macros and square-bracket syntax', () => {
    const files = {
      ...baseFiles,
      'square-args.ftl': `[#ftl]\n[#import "components/components.ftl" as components]\n[#macro local a b=""]\${a}[/#macro]\n[@local a="1" b="2"/]\n[@components.formField fieldName="x" entity="y"/]\n`
    };
    const repo = makeRepo(files);
    const page = `${ROOT}/square-args.ftl`;
    const localB = defAt(repo, page, '[@local a="1" b');
    expect(localB!.kind).toBe('param');
    expect(localB!.filePath).toBe(page);
    expect(nameRangeText(repo, page, localB!.targetSelectionRange)).toBe('b');

    const importedField = defAt(repo, page, '[@components.formField fieldName');
    expect(importedField!.kind).toBe('param');
    expect(importedField!.filePath).toBe(COMPONENTS);
    expect(nameRangeText(repo, COMPONENTS, importedField!.targetSelectionRange)).toBe('fieldName');
  });

  it('does not resolve a definition inside an argument value or for a missing parameter', () => {
    const repo = makeRepo(baseFiles);
    const page = PAGE;
    const text = repo.getText(page)!;
    const valueOffset = text.indexOf('fieldName="taxId"') + 'fieldName="tax'.length;
    expect(getDefinitions(text, valueOffset, page, { repository: repo })).toBeUndefined();
    const files = {
      'components/components.ftl': `<#macro formField fieldName>\n  <input>\n</#macro>`,
      'page.ftl': `<#import "components/components.ftl" as components>\n<@components.formField fieldName="x" nonexistent="y"/>`
    };
    const repo2 = makeRepo(files);
    const page2 = `${ROOT}/page.ftl`;
    expect(defAt(repo2, page2, '<@components.formField fieldName="x" nonexistent')).toBeUndefined();
  });
});

describe('go to definition: functions in expressions', () => {
  const files = {
    'fragments/icons.ftl': `<#function slug value><#return value></#function>`,
    'fragments/ui.ftl': `<#import "icons.ftl" as icons>\n<#function initials name>\n  <#return name>\n</#function>\n<#macro button>x</#macro>`,
    'page.ftl': `<#import "fragments/ui.ftl" as ui>
<#function localFn value><#return value></#function>
\${localFn(user.name)}
\${ui.initials(user.name)}
\${ui.icons.slug(user.name)}
\${ui.button}
<#if ui.initials(user.name) == "A">ok</#if>
<@ui.button title=ui.initials(user.name)/>`
  };

  it('goes from local and imported calls to the function definition', () => {
    const repo = makeRepo(files);
    const page = `${ROOT}/page.ftl`;
    const ui = `${ROOT}/fragments/ui.ftl`;
    const icons = `${ROOT}/fragments/icons.ftl`;

    const local = defAt(repo, page, '${localFn');
    expect(local).toBeDefined();
    expect(local!.kind).toBe('function');
    expect(local!.filePath).toBe(page);
    expect(nameRangeText(repo, page, local!.targetSelectionRange)).toBe('localFn');
    expect(nameRangeText(repo, page, local!.targetRange)).toBe('<#function localFn value>');

    const imported = defAt(repo, page, '${ui.initials');
    expect(imported!.kind).toBe('function');
    expect(imported!.filePath).toBe(ui);
    expect(nameRangeText(repo, ui, imported!.targetSelectionRange)).toBe('initials');
    expect(nameRangeText(repo, ui, imported!.targetRange)).toBe('<#function initials name>');

    const nested = defAt(repo, page, '${ui.icons.slug');
    expect(nested!.kind).toBe('function');
    expect(nested!.filePath).toBe(icons);
    expect(nameRangeText(repo, icons, nested!.targetSelectionRange)).toBe('slug');
  });

  it('resolves functions inside directive and macro arguments', () => {
    const repo = makeRepo(files);
    const page = `${ROOT}/page.ftl`;
    const ui = `${ROOT}/fragments/ui.ftl`;
    const inDirective = defAt(repo, page, '<#if ui.initials');
    expect(inDirective!.kind).toBe('function');
    expect(inDirective!.filePath).toBe(ui);
    const inMacroArg = defAt(repo, page, '<@ui.button title=ui.initials');
    expect(inMacroArg!.kind).toBe('function');
    expect(inMacroArg!.filePath).toBe(ui);
  });

  it('on a function call alias, goes to the import', () => {
    const repo = makeRepo(files);
    const page = `${ROOT}/page.ftl`;
    const alias = defAt(repo, page, '${ui', 1, '${ui'.length);
    // The first ${ui.initials} is occurrence 1 of "${ui" (occurrence 0 is ${localFn..., which does not contain "${ui").
    expect(alias).toBeDefined();
    expect(alias!.kind).toBe('alias');
    expect(alias!.filePath).toBe(page);
    expect(nameRangeText(repo, page, alias!.targetSelectionRange)).toBe('ui');
  });

  it('does not confuse macros, built-ins, strings or non-call references with functions', () => {
    const repo = makeRepo(files);
    const page = `${ROOT}/page.ftl`;
    const text = repo.getText(page)!;
    // ui.button is a macro, not a function.
    const macroRef = text.indexOf('${ui.button}') + '${ui.button'.length;
    expect(getDefinitions(text, macroRef, page, { repository: repo })).toBeUndefined();
    // Without parentheses it is not a function call.
    const plain = defAt(repo, page, '${ui.button', 0, '${ui.button'.length);
    expect(plain).toBeUndefined();
    // Built-in.
    const builtinText = '<#assign x = name?upper_case>';
    expect(getDefinitions(builtinText, builtinText.indexOf('upper_case') + 4, `${ROOT}/other.ftl`, { repository: repo })).toBeUndefined();
    // String literal that looks like a call.
    const stringText = '${"localFn(x)"}';
    expect(getDefinitions(stringText, stringText.indexOf('localFn') + 2, page, { repository: repo })).toBeUndefined();
  });
});
});
