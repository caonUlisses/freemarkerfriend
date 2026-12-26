import { describe, expect, it } from 'vitest';
import { parseTemplate } from '../src/core/parser';
import { resolveSyntax, settingsFromFreeMarkerSettings, DEFAULT_SYNTAX_SETTINGS } from '../src/core/syntax';
import { TemplateRepository } from '../src/core/repository';
import { getCompletions, CompletionOptions } from '../src/core/completion';
import { parseJavaFile } from '../src/core/spring/java';
import { JavaTypeIndex } from '../src/core/spring/types';
import { buildTemplateBindings, groupBindingsByTemplate } from '../src/core/spring/bindings';

const ROOT = '/ws/src/main/resources/templates';

function repoWith(files: Record<string, string>, opts: Partial<{ roots: string[]; settings: typeof DEFAULT_SYNTAX_SETTINGS }> = {}) {
  const templates = new Map<string, string>();
  for (const [rel, text] of Object.entries(files)) templates.set(`${ROOT}/${rel}`, text);
  return new TemplateRepository(templates, { templateRoots: opts.roots ?? [ROOT], syntaxSettings: opts.settings });
}

function complete(repo: TemplateRepository, rel: string, marker: string, options: Partial<CompletionOptions> = {}, occurrence = -1) {
  const text = repo.getText(`${ROOT}/${rel}`)!;
  const at = occurrence === -1 ? text.lastIndexOf(marker) : nthIndexOf(text, marker, occurrence);
  if (at === -1) throw new Error(`marker ${marker} not found`);
  return getCompletions(text, at + marker.length, `${ROOT}/${rel}`, { repository: repo, ...options });
}

function nthIndexOf(text: string, needle: string, n: number): number {
  let from = 0;
  for (let i = 0; i <= n; i++) {
    const at = text.indexOf(needle, from);
    if (at === -1) return -1;
    if (i === n) return at;
    from = at + 1;
  }
  return -1;
}

function labels(items: { label: string }[]) {
  return items.map(i => i.label);
}

describe('syntax resolution', () => {
  it('defaults to angle + legacy', () => {
    const s = resolveSyntax('Hello ${name}');
    expect(s.tag).toBe('angle');
    expect(s.interpolation).toBe('legacy');
  });

  it('uses the ftl header delimiter regardless of configuration', () => {
    const s = resolveSyntax('  [#ftl]\n[#if x]x[/#if]', { tagSyntax: 'auto', interpolationSyntax: 'square' });
    expect(s.tag).toBe('square');
    expect(s.detectedBy).toBe('header');
    expect(s.interpolation).toBe('square');
    const s2 = resolveSyntax('<#ftl>\n<#if x>x</#if>', { tagSyntax: 'square', interpolationSyntax: 'dollar' });
    expect(s2.tag).toBe('angle');
    expect(s2.detectedBy).toBe('header');
  });

  it('auto-detects the first tag but ignores [= interpolation', () => {
    const s = resolveSyntax('Hello [=name] [#if ok]x[/#if]', { tagSyntax: 'auto', interpolationSyntax: 'square' });
    expect(s.tag).toBe('square');
    expect(s.detectedBy).toBe('auto');
    const s2 = resolveSyntax('Hello <#if ok>x</#if> [=name]', { tagSyntax: 'auto', interpolationSyntax: 'square' });
    expect(s2.tag).toBe('angle');
  });

  it('maps FreeMarker setting names', () => {
    expect(settingsFromFreeMarkerSettings({ tag_syntax: 'square_bracket', interpolation_syntax: 'square_bracket' }))
      .toEqual({ tagSyntax: 'square', interpolationSyntax: 'square' });
  });
});

describe('parser', () => {
  it('indexes imports, macros and functions in angle syntax', () => {
    const text = `<#import "fragments/ui.ftl" as ui>
<#macro card user title="Oi">
  <#nested>
</#macro>
<#function double x>
  <#return x * 2>
</#function>
<@ui.button label="Salvar" />
\${ui.format(user)}
`;
    const a = parseTemplate(text);
    expect(a.imports).toMatchObject([{ path: 'fragments/ui.ftl', alias: 'ui' }]);
    expect(a.macros.map(m => [m.name, m.kind, m.hasNested, m.params.map(p => p.name)]))
      .toEqual([['card', 'macro', true, ['user', 'title']], ['double', 'function', false, ['x']]]);
    expect(a.variables.filter(v => v.kind === 'param').map(v => v.name)).toEqual(['user', 'title', 'x']);
  });

  it('supports bracket syntax including imports, calls and interpolation', () => {
    const text = `[#import "fragments/ui.ftl" as ui]
[#macro card user]
  [@ui.button label="Salvar"/]
  [=ui.format(user)]
[/#macro]
`;
    const a = parseTemplate(text, { tagSyntax: 'square', interpolationSyntax: 'square' });
    expect(a.syntax.tag).toBe('square');
    expect(a.imports).toMatchObject([{ path: 'fragments/ui.ftl', alias: 'ui' }]);
    expect(a.macros.map(m => m.name)).toEqual(['card']);
    expect(a.interpolations.map(i => i.kind)).toEqual(['square']);
  });

  it('tracks assign and loop variables with scopes', () => {
    const text = `<#assign total = 1>
<#list users as user>
  <#list user.orders as o>
    \${o.id}
  </#list>
  <#assign inner = user.name>
</#list>
\${total}`;
    const a = parseTemplate(text);
    expect(a.variables.filter(v => v.kind === 'assign').map(v => v.name)).toEqual(['total', 'inner']);
    const loops = a.variables.filter(v => v.kind === 'loop');
    expect(loops.map(v => [v.name, v.sourceExpr])).toEqual([['user', 'users'], ['o', 'user.orders']]);
    const innerOffset = text.indexOf('${o.id}');
    expect(loops.find(v => v.name === 'o')!.scopeStart).toBeLessThan(innerOffset);
    expect(loops.find(v => v.name === 'o')!.scopeEnd).toBeGreaterThan(innerOffset);
  });

  it('handles strings and parentheses containing tag closers', () => {
    const text = `<#if (count > 0) && label != "a>b">
  ok
</#if>
<#assign x = "}">`;
    const a = parseTemplate(text);
    expect(a.tags.filter(t => t.kind === 'directive').map(t => t.name)).toEqual(['if', 'assign']);
  });

  it('detects incomplete tags and interpolations while typing', () => {
    const a = parseTemplate('<#li');
    expect(a.tags[0]).toMatchObject({ kind: 'directive', name: 'li', incomplete: true });
    const b = parseTemplate('${user.na');
    expect(b.interpolations[0]).toMatchObject({ kind: 'dollar', incomplete: true });
  });
});

describe('completion: FTL core', () => {
  it('suggests directives with the right syntax and closing tags', () => {
    const repo = repoWith({ 'a.ftl': '<#\n' });
    const angle = complete(repo, 'a.ftl', '<#');
    const ifItem = angle.find(i => i.label === 'if')!;
    expect(ifItem.insertText).toContain('if ${1:condition}>');
    expect(ifItem.insertText).toContain('</#if>');

    const repo2 = repoWith({ 'a.ftl': '[#\n' }, { settings: { tagSyntax: 'square', interpolationSyntax: 'square' } });
    const square = complete(repo2, 'a.ftl', '[#');
    expect(square.find(i => i.label === 'if')!.insertText).toContain('[/#if]');
    expect(square.find(i => i.label === 'if')!.insertText).toContain('if ${1:condition}]');
  });

  it('suggests built-ins after ?', () => {
    const repo = repoWith({ 'a.ftl': '${name?up}' });
    const items = complete(repo, 'a.ftl', '?up');
    expect(labels(items)).toContain('upper_case');
  });

  it('completes imported namespace macros and functions across files', () => {
    const repo = repoWith({
      'fragments/ui.ftl': '<#macro button label class=""><#nested></#macro>\n<#function format v><#return v></#function>',
      'users.ftl': '<#import "fragments/ui.ftl" as ui>\n<@ui.\n${ui.}'
    });
    const macros = complete(repo, 'users.ftl', '<@ui.');
    expect(labels(macros)).toEqual(['button']);
    const macroItem = macros[0];
    expect(macroItem.insertText).toContain('button label="${1:label}">');
    expect(macroItem.insertText).toContain('</@ui.button>');

    const fn = complete(repo, 'users.ftl', '${ui.');
    expect(labels(fn)).toEqual(['format']);
    expect(fn[0].insertText).toContain('format(${1:v})');
  });

  it('offers imported macros directly after <@', () => {
    const repo = repoWith({
      'fragments/ui.ftl': '<#macro button label=""><#nested></#macro>',
      'users.ftl': '<#import "fragments/ui.ftl" as ui>\n<@'
    });
    const items = complete(repo, 'users.ftl', '<@');
    expect(labels(items)).toContain('ui.button');
  });

  it('supports bracket syntax imports, macro calls and interpolation end to end', () => {
    const repo = repoWith({
      'fragments/ui.ftl': '[#macro button label]${label}[/#macro]\n[#function format v]${v}[/#function]',
      'users.ftl': '[#import "fragments/ui.ftl" as ui]\n[@ui.]\n[=ui.]',
    }, { settings: { tagSyntax: 'square', interpolationSyntax: 'square' } });
    const macros = complete(repo, 'users.ftl', '[@ui.');
    expect(labels(macros)).toEqual(['button']);
    expect(macros[0].insertText).toBe('button label="${1:label}"/]');
    const fn = complete(repo, 'users.ftl', '[=ui.');
    expect(labels(fn)).toEqual(['format']);
  });

  it('completes import paths inside quotes', () => {
    const repo = repoWith({
      'fragments/ui.ftl': '<#macro x></#macro>',
      'users.ftl': '<#import "'
    });
    const items = complete(repo, 'users.ftl', '"');
    expect(labels(items)).toContain('fragments/ui.ftl');
    expect(labels(items)).toContain('/fragments/ui.ftl');
    expect(labels(items)).toContain('/spring.ftl');
  });

  it('offers the spring.ftl macro catalog through an unresolved classpath import', () => {
    const repo = repoWith({
      'form.ftl': '<#import "/spring.ftl" as spring>\n<@spring.'
    });
    const items = complete(repo, 'form.ftl', '<@spring.');
    expect(labels(items)).toContain('formInput');
    expect(labels(items)).toContain('message');
    expect(labels(items)).not.toContain('contains'); // function, not a macro
    const fn = complete(repo, 'form.ftl', '<@spring.');
    void fn;
    const repo2 = repoWith({ 'form.ftl': '<#import "/spring.ftl" as spring>\n${spring.contains}' });
    const fns = complete(repo2, 'form.ftl', '${spring.');
    expect(labels(fns)).toContain('contains');
  });

  it('respects square interpolation: ${ is text, [= completes', () => {
    const repo = repoWith({ 'a.ftl': '${na' }, { settings: { tagSyntax: 'square', interpolationSyntax: 'square' } });
    expect(complete(repo, 'a.ftl', '${na')).toEqual([]);
    const repo2 = repoWith({ 'a.ftl': '[#assign name="x"]\n[=na' }, { settings: { tagSyntax: 'square', interpolationSyntax: 'square' } });
    expect(labels(complete(repo2, 'a.ftl', '[=na'))).toContain('name');
  });
});

describe('completion: Spring model', () => {
  const controller = `package com.example.demo;

import java.util.List;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;

@Controller
public class UsersController {

  private List<User> users;

  @ModelAttribute("siteName")
  public String siteName() {
    return "Demo";
  }

  @GetMapping("/users")
  public String list(Model model) {
    model.addAttribute("users", users);
    model.addAttribute(new Filter());
    return "users/list";
  }

  @GetMapping("/users/new")
  public String create(Model model) {
    model.addAttribute("form", new UserForm());
    return "users/form";
  }
}`;

  const userClass = `package com.example.demo;

import java.util.List;
import org.springframework.stereotype.Component;

public class User {
  private String name;
  private Address address;
  public String getName() { return name; }
  public Address getAddress() { return address; }
}`;
  const addressClass = `package com.example.demo;
public class Address {
  private String city;
  public String getCity() { return city; }
}`;
  const listClass = `package com.example.demo;
public class UserList extends java.util.ArrayList<User> {}
`;
  const filterClass = `package com.example.demo;
public class Filter {
  private String query;
  public String getQuery() { return query; }
}`;
  const snippet = `<#list users as user>
  \${user.}
</#list>
\${}
\${user.}
\${users.}`;

  function buildSpring() {
    const templates = new Map<string, string>([
      [`${ROOT}/users/list.ftl`, '<#list users as user>\n  ${user.}\n</#list>\n${}'],
      [`${ROOT}/users/form.ftl`, '${form.}'],
    ]);
    const java = [controller, userClass, addressClass, filterClass].map((src, i) => parseJavaFile(src, `/ws/C${i}.java`));
    const index = new JavaTypeIndex(java);
    const bindings = groupBindingsByTemplate(buildTemplateBindings({
      templateRoots: [ROOT], suffix: '.ftl', javaFiles: java, knownTemplatePaths: new Set(templates.keys())
    }));
    const repo = new TemplateRepository(templates, { templateRoots: [ROOT] });
    const options: Partial<CompletionOptions> = {
      javaTypes: index,
      modelAttributesForTemplate: (p) => bindings.get(p)?.flatMap(b => b.attributes) ?? []
    };
    return { repo, options };
  }

  it('offers controller attributes only in the matching template', () => {
    const { repo, options } = buildSpring();
    const items = complete(repo, 'users/list.ftl', '${', options);
    expect(labels(items)).toContain('users');
    expect(labels(items)).toContain('siteName');
    expect(labels(items)).toContain('filter');
    expect(labels(items)).not.toContain('form');
  });

  it('offers properties through Spring types and loop variables', () => {
    const { repo, options } = buildSpring();
    const loopItems = complete(repo, 'users/list.ftl', '${user.', options);
    expect(labels(loopItems)).toEqual(expect.arrayContaining(['name', 'address']));
  });

  it('resolves nested properties after a list loop variable', () => {
    const { repo, options } = buildSpring();
    // Replace snippet with nested access inside the loop.
    const text = `<#list users as user>\n  \${user.address.}\n</#list>`;
    repo.setText(`${ROOT}/users/list.ftl`, text);
    const offset = text.indexOf('${user.address.') + '${user.address.'.length;
    const items = getCompletions(text, offset, `${ROOT}/users/list.ftl`, { repository: repo, ...options });
    expect(labels(items)).toContain('city');
  });
});
