# Changelog

## 0.9.0

- Route controller CodeLens on `<a href="...">` lines: matches static and parameterized Spring MVC GET/HEAD routes and opens the corresponding Java controller method at the mapped position.

## 0.8.0

- Spring MVC route completion in `<a href="...">` attributes for `@Controller` and `@RestController` mappings, combining class and method paths (including arrays, string constants and HTTP method filters) and suggesting GET/HEAD-compatible routes.

## 0.7.0

- Import CodeLens for `<#import>` directives: open the imported template (`Open template`) or create it when missing (`Create template`), for relative and root-relative imports, with automatic refresh when templates are created or deleted.

## 0.6.1

- CSS class completion now follows local `@import` chains recursively from linked stylesheets, including relative and root-relative imports, with cycle protection and incremental updates when imported CSS files change.

## 0.6.0

- CSS class completion inside HTML `class` attributes, using local stylesheets referenced by `<link rel="stylesheet">` tags in project templates (including layout macros), with incremental updates on CSS/template changes.

## 0.5.0

- LSP performance improvements: cached template analyses, namespaces, imports and template suggestions; incremental template/Java index updates; debounced file watcher events; document-based position mapping; scoped Spring binding recomputation; and reduced unnecessary requests on Java files.

## 0.4.0

- Extract macro code action for selected template blocks, inserting the macro after `<#ftl>` and imports with automatic parameters for loop, macro and local variables.

## 0.3.0

- FreeMarker + HTML formatter for full documents and selections, with configurable HTML indentation (`freeMarkerFriend.format.indentHtml`).

## 0.2.0

- Controller view CodeLens on return lines: `Open view` for existing templates and `Create view` for missing templates, controlled by `freeMarkerFriend.spring.controllerCodeLens`.

## 0.1.1

First public release as FreeMarkerFriend.

- FreeMarkerFriend branding (`caonUlisses.freemarker-friend`), new logo and 128×128 icon, dark marketplace banner, and GitHub repository/homepage metadata.
- Full English documentation, UI messages, settings descriptions, completion documentation and examples.
- `ftl` language for `.ftl`, `.ftlh` and `.ftlx`, with a TextMate grammar for angle and square-bracket tags, `$ {}`, `# {}` and `[=...]` interpolations, built-ins, macros, comments and embedded HTML.
- FTL injection inside HTML attributes.
- Emmet enabled by default for `ftl → html`, with a command to restore the mapping.
- LSP server with autocomplete for directives, built-ins, variables, macros, functions, namespaces and import paths.
- Full support for `<#import ...>` and `[#import ...]`, including chained imports, cycles, aliases and a built-in `/spring.ftl` catalog.
- Syntax resolution by `#ftl` header, Spring configuration and `auto_detect`; legacy, dollar and square-bracket interpolation.
- Static integration with `spring-boot-starter-freemarker`: project discovery, properties/YAML configuration with profiles, controller-to-view mapping and model attributes.
- Java property completion with generic type and loop variable inference.
- Go to definition for macro calls (`<@alias.macro>`, `[@alias.macro]`, closing tags and local calls), named arguments, functions in expressions, namespace aliases and `#import`/`#include` paths.
- Settings `freeMarkerFriend.spring.enabled`, `freeMarkerFriend.spring.extraModelAttributes` and `freeMarkerFriend.additionalTemplateRoots`.
- Publishing identity `caonUlisses.freemarker-friend`, custom 128×128 icon and dark banner matching the visual identity.
