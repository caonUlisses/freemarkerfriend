import { describe, expect, it } from 'vitest';
import { parseTemplate } from '../src/core/parser';
import { DEFAULT_SYNTAX_SETTINGS, SyntaxSettings } from '../src/core/syntax';
import { TemplateRepository } from '../src/core/repository';
import { getCompletions, CompletionOptions } from '../src/core/completion';
import { parseJavaFile } from '../src/core/spring/java';
import { parseProperties, parseYamlConfig, extractSpringFreemarkerConfig, resolveTemplateRoots, mergeConfigs } from '../src/core/spring/config';
import { JavaTypeIndex } from '../src/core/spring/types';

const ROOT = '/ws/templates';

function repo(files: Record<string, string>, settings?: SyntaxSettings) {
  const map = new Map<string, string>();
  for (const [rel, text] of Object.entries(files)) map.set(`${ROOT}/${rel}`, text);
  return new TemplateRepository(map, { templateRoots: [ROOT], syntaxSettings: settings });
}

function complete(r: TemplateRepository, rel: string, marker: string, options: Partial<CompletionOptions> = {}, occurrence = -1) {
  const text = r.getText(`${ROOT}/${rel}`)!;
  let at = -1;
  if (occurrence === -1) at = text.lastIndexOf(marker);
  else {
    let from = 0;
    for (let i = 0; i <= occurrence; i++) {
      at = text.indexOf(marker, from);
      from = at + 1;
    }
  }
  if (at === -1) throw new Error(`marker not found: ${marker}`);
  return getCompletions(text, at + marker.length, `${ROOT}/${rel}`, { repository: r, ...options });
}

const labels = (items: { label: string }[]) => items.map(i => i.label);

describe('syntax modes and auto detection', () => {
  it('auto-detects square tags from the first tag and completes accordingly', () => {
    const settings: SyntaxSettings = { tagSyntax: 'auto', interpolationSyntax: 'square' };
    const r = repo({
      'lib.ftl': '[#ftl]\n[#macro m a]x[/#macro]\n[#function f v]x[/#function]',
      'page.ftl': '[#import "lib.ftl" as l]\n[@l.]\n[=l.]\n[#i]'
    }, settings);
    expect(labels(complete(r, 'page.ftl', '[@l.'))).toEqual(['m']);
    expect(labels(complete(r, 'page.ftl', '[=l.'))).toEqual(['f']);
    const dir = complete(r, 'page.ftl', '[#i');
    expect(dir.find(i => i.label === 'if')!.insertText).toContain('[/#if]');
  });

  it('auto mode ignores [= for tag detection and uses angle when the first tag is angle', () => {
    const settings: SyntaxSettings = { tagSyntax: 'auto', interpolationSyntax: 'square' };
    const r = repo({ 'a.ftl': '<#assign x=1>[=x]\n[#if x]text[/#if]' }, settings);
    // The first tag is <#assign>, so [#if] is text in angle syntax.
    const text = r.getText(`${ROOT}/a.ftl`)!;
    expect(parseTemplate(text, settings).syntax.tag).toBe('angle');
  });

  it('ftl header determines tag syntax but interpolation still comes from configuration', () => {
    const settings: SyntaxSettings = { tagSyntax: 'square', interpolationSyntax: 'square' };
    const r = repo({
      'angle.ftlh': '<#ftl>\n<#assign name="x">\n${na}\n[=na]'
    }, settings);
    // Square interpolation: ${na} is text; [=na] completes.
    expect(labels(complete(r, 'angle.ftlh', '${na'))).toEqual([]);
    expect(labels(complete(r, 'angle.ftlh', '[=na'))).toContain('name');
  });

  it('dollar interpolation mode disables #{...}', () => {
    const settings: SyntaxSettings = { tagSyntax: 'angle', interpolationSyntax: 'dollar' };
    const a = parseTemplate('<#assign x=1>#{x} ${x}', settings);
    expect(a.interpolations.map(i => i.kind)).toEqual(['dollar']);
  });

  it('legacy mode completes inside #{...}', () => {
    const r = repo({ 'a.ftl': '<#assign total=1>\n#{tot' }, DEFAULT_SYNTAX_SETTINGS);
    expect(labels(complete(r, 'a.ftl', '#{tot'))).toContain('total');
  });
});

describe('imports and namespaces', () => {
  it('resolves nested imported namespaces', () => {
    const r = repo({
      'fragments/icons.ftl': '<#macro icon name/>',
      'fragments/ui.ftl': '<#import "icons.ftl" as ic>\n<#macro button label><#nested></#macro>',
      'page.ftl': '<#import "fragments/ui.ftl" as ui>\n<@ui.ic.'
    });
    expect(labels(complete(r, 'page.ftl', '<@ui.ic.'))).toEqual(['icon']);
  });

  it('exports macros defined in square syntax to an angle caller', () => {
    const r = repo({
      'parts.ftl': '[#ftl]\n[#macro badge text]${text}[/#macro]',
      'page.ftl': '<#import "parts.ftl" as p>\n<@p.'
    });
    const items = complete(r, 'page.ftl', '<@p.');
    expect(labels(items)).toEqual(['badge']);
    expect(items[0].insertText).toContain('badge text="${1:text}"/>');
  });

  it('does not loop on cyclic imports', () => {
    const r = repo({
      'a.ftl': '<#import "b.ftl" as b>\n<#macro ma/>',
      'b.ftl': '<#import "a.ftl" as a>\n<#macro mb/>',
      'page.ftl': '<#import "a.ftl" as a>\n<@a.b.'
    });
    expect(labels(complete(r, 'page.ftl', '<@a.b.'))).toEqual(['mb']);
  });

  it('uses the alias binding in effect at the cursor position', () => {
    const r = repo({
      'one.ftl': '<#macro first/>',
      'two.ftl': '<#macro second/>',
      'page.ftl': '<#import "one.ftl" as ui>\n<@ui.>\n<#import "two.ftl" as ui>\n<@ui.>'
    });
    const before = complete(r, 'page.ftl', '<@ui.'); // last occurrence: second
    expect(labels(before)).toEqual(['second']);
    // Cursor on the first <@ui. (occurrence 0 of the "<@ui." marker)
    const text = r.getText(`${ROOT}/page.ftl`)!;
    const firstOffset = text.indexOf('<@ui.') + '<@ui.'.length;
    const items = getCompletions(text, firstOffset, `${ROOT}/page.ftl`, { repository: r });
    expect(labels(items)).toEqual(['first']);
  });

  it('completes import paths in square syntax inside quotes', () => {
    const settings: SyntaxSettings = { tagSyntax: 'square', interpolationSyntax: 'square' };
    const r = repo({
      'fragments/card.ftl': '[#macro card/]',
      'page.ftl': '[#import "frag'
    }, settings);
    expect(labels(complete(r, 'page.ftl', '"frag'))).toContain('fragments/card.ftl');
    expect(labels(complete(r, 'page.ftl', '"frag'))).toContain('/fragments/card.ftl');
  });

  it('supports spring.ftl functions and macros in square syntax', () => {
    const settings: SyntaxSettings = { tagSyntax: 'square', interpolationSyntax: 'square' };
    const r = repo({
      'form.ftl': '[#ftl]\n[#import "/spring.ftl" as spring]\n[@spring.]\n[=spring.]'
    }, settings);
    // [=spring.] with square interpolation and import resolved by the built-in catalog.
    const fns = complete(r, 'form.ftl', '[=spring.');
    expect(labels(fns)).toContain('contains');
    const macros = complete(r, 'form.ftl', '[@spring.');
    expect(labels(macros)).toContain('formInput');
  });

  it('invalidates cached namespaces, import resolution and template suggestions', () => {
    const files = new Map<string, string>([
      [`${ROOT}/icons.ftl`, '<#macro old/>'],
      [`${ROOT}/ui.ftl`, '<#import "icons.ftl" as ic>\n<#macro button/>'],
      [`${ROOT}/page.ftl`, '<#import "ui.ftl" as ui>\n<@ui.ic.']
    ]);
    const r = new TemplateRepository(files, { templateRoots: [ROOT] });
    expect(labels(complete(r, 'page.ftl', '<@ui.ic.'))).toEqual(['old']);
    expect(labels(complete(r, 'page.ftl', '<@ui.ic.'))).toEqual(['old']);

    r.setText(`${ROOT}/icons.ftl`, '<#macro fresh/>');
    expect(labels(complete(r, 'page.ftl', '<@ui.ic.'))).toEqual(['fresh']);

    expect(r.templateSuggestions(`${ROOT}/page.ftl`)).not.toContain('new.ftl');
    r.setText(`${ROOT}/new.ftl`, '<#macro added/>');
    expect(r.templateSuggestions(`${ROOT}/page.ftl`)).toContain('new.ftl');
  });

  it('reuses the cached analysis for identical template text', () => {
    const r = repo({ 'a.ftl': '<#assign x=1>\n${x}' });
    const text = r.getText(`${ROOT}/a.ftl`)!;
    const first = r.getAnalysisFor(`${ROOT}/a.ftl`, text);
    const second = r.getAnalysisFor(`${ROOT}/a.ftl`, text);
    expect(second).toBe(first);
  });

  it('suggests macro parameters with defaults omitted and required parameters as placeholders', () => {
    const r = repo({
      'lib.ftl': '<#macro input name type="text" extra...><#nested></#macro>',
      'page.ftl': '<#import "lib.ftl" as l>\n<@l.'
    });
    const item = complete(r, 'page.ftl', '<@l.')[0];
    expect(item.insertText).toContain('input name="${1:name}">');
    expect(item.insertText).toContain('</@l.input>');
    expect(item.insertText).not.toContain('type=');
  });
});

describe('Spring config parsing', () => {
  it('parses .properties with relaxed names and list indices', () => {
    const raw = parseProperties(`
spring.freemarker.suffix=.ftlh
spring.freemarker.templateLoaderPath[0]=classpath:/templates/
spring.freemarker.template-loader-path[1]=file:./views/
spring.freemarker.settings.tag_syntax=square_bracket
spring.freemarker.settings.interpolation_syntax=square_bracket
`);
    const config = extractSpringFreemarkerConfig(raw);
    expect(config.suffix).toBe('.ftlh');
    expect(config.templateLoaderPaths).toEqual(['classpath:/templates/', 'file:./views/']);
    expect(config.syntax).toEqual({ tagSyntax: 'square', interpolationSyntax: 'square' });
    expect(resolveTemplateRoots('/proj', config.templateLoaderPaths)).toEqual([
      '/proj/src/main/resources/templates', '/proj/views'
    ]);
  });

  it('merges profile configs over base YAML', () => {
    const base = parseYamlConfig(`spring:
  profiles:
    active: dev
  freemarker:
    expose-spring-macro-helpers: false
`);
    const dev = parseYamlConfig(`spring:
  freemarker:
    suffix: .ftlh
    expose-spring-macro-helpers: true
    expose-request-attributes: true
`);
    const config = extractSpringFreemarkerConfig(mergeConfigs(base, dev));
    expect(config.exposeSpringMacroHelpers).toBe(true);
    expect(config.exposeRequestAttributes).toBe(true);
    expect(config.suffix).toBe('.ftlh');
  });

  it('supports custom file template loader paths', () => {
    expect(resolveTemplateRoots('/p', ['file:/abs/views', 'classpath*:/t/'])).toEqual(['/abs/views', '/p/src/main/resources/t']);
  });
});

describe('Java parsing extras', () => {
  const src = `package com.example.web;
import com.example.model.User;
import java.util.List;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.ModelAndView;

@Controller
public class DemoController {
  private static final String VIEW = "demo/view";

  @GetMapping("/a")
  public String a(Model model, @ModelAttribute("query") SearchQuery query) {
    List<User> users = service.findAll();
    model.addAttribute("users", users);
    return VIEW;
  }

  @GetMapping("/b")
  public ModelAndView b() {
    ModelAndView mav = new ModelAndView("demo/mav");
    mav.addObject("item", new Item());
    return mav;
  }
}`;

  it('infers generics from local variables, @ModelAttribute params and view constants', () => {
    const file = parseJavaFile(src);
    const cls = file.classes[0];
    expect(cls.isController).toBe(true);
    const a = cls.handlers.find(h => h.methodName === 'a')!;
    expect(a.views.map(view => view.name)).toEqual(['demo/view']);
    expect(src.slice(a.views[0].start, a.views[0].end)).toBe('VIEW');
    expect(a.attributes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'query', type: 'SearchQuery', source: 'model-attribute-param' }),
      expect.objectContaining({ name: 'users', type: 'List<User>', source: 'add-attribute' })
    ]));
  });

  it('extracts ModelAndView views and addObject attributes', () => {
    const cls = parseJavaFile(src).classes[0];
    const b = cls.handlers.find(h => h.methodName === 'b')!;
    expect(b.views.map(view => view.name)).toEqual(['demo/mav']);
    expect(src.slice(b.views[0].start, b.views[0].end)).toBe('"demo/mav"');
    expect(b.attributes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'item', type: 'Item' })
    ]));
  });

  it('indexes properties from getters and record components', () => {
    const files = [
      parseJavaFile(`package p; public class User { private String name; public String getName() { return name; } public boolean isActive() { return true; } }`),
      parseJavaFile(`package p; public record Address(String city, String zip) {}`)
    ];
    const index = new JavaTypeIndex(files);
    const user = index.resolveType('User', { packageName: 'p', imports: [] })!;
    expect(index.propertiesOf(user).map(p => p.name)).toEqual(expect.arrayContaining(['name', 'active']));
    const addr = index.resolveType('Address', { packageName: 'p', imports: [] })!;
    expect(index.propertiesOf(addr).map(p => p.name)).toEqual(['city', 'zip']);
  });
});

describe('type inference in loops', () => {
  it('propagates Map<String, List<User>> through two nested loops', async () => {
    const { buildTemplateBindings } = await import('../src/core/spring/bindings');
    const controller = `package p;
import java.util.*;
import com.example.User;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
@Controller public class C {
  @GetMapping("/x") public String x(Model model) {
    Map<String, List<User>> groups = service.groups();
    model.addAttribute("groups", groups);
    return "x";
  }
}`;
    const user = 'package com.example; public class User { private Address address; public Address getAddress(){return address;} }';
    const address = 'package com.example; public class Address { private String city; public String getCity(){return city;} }';
    const files = [controller, user, address].map((src, i) => parseJavaFile(src, 'C' + i + '.java'));
    const index = new JavaTypeIndex(files);
    const bindings = buildTemplateBindings({
      templateRoots: [ROOT], suffix: '.ftl', javaFiles: files, knownTemplatePaths: new Set([ROOT + '/x.ftl'])
    });
    const text = '<#list groups as key, users>\n<#list users as user>\n${user.address.}\n</#list>\n</#list>';
    const r = new TemplateRepository(new Map([[ROOT + '/x.ftl', text]]), { templateRoots: [ROOT] });
    const at = text.indexOf('${user.address.') + '${user.address.'.length;
    const items = getCompletions(text, at, ROOT + '/x.ftl', {
      repository: r, javaTypes: index, modelAttributesForTemplate: () => bindings.flatMap(b => b.attributes)
    });
    expect(items.map(i => i.label)).toContain('city');
  });
});
