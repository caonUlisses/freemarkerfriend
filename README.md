![FreeMarkerFriend](images/logo.png)

# FreeMarkerFriend

[Install from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=caonUlisses.freemarker-friend) · `caonUlisses.freemarker-friend` · [GitHub repository](https://github.com/caonUlisses/freemarkerfriend)

A VS Code extension with first-class support for FreeMarker templates in Spring Boot projects. It provides syntax highlighting, Emmet, formatting, autocomplete for directives, built-ins, macros and `Model` attributes, plus **Go to definition** and static integration with Spring controllers.

It also works in projects that use FreeMarker without Spring.

## Installation

- From the Marketplace: [caonUlisses.freemarker-friend](https://marketplace.visualstudio.com/items?itemName=caonUlisses.freemarker-friend)
- Or from the command line:

```bash
code --install-extension caonUlisses.freemarker-friend
```

## Features

- **Syntax highlighting** for `<#...>` and `[#...]`, `${...}`, `#{...}` and `[=...]`, comments, strings, built-ins and macros, with embedded HTML/CSS/JS.
- **Emmet** enabled automatically for FTL files (`ftl → html`).
- **Formatting** for FreeMarker directives and nested HTML, with support for document and selection formatting.
- **Extract macro** refactoring for selected blocks, with automatic parameters for loop and local variables.
- **CSS class completion** in HTML `class` attributes from local stylesheets linked with `<link rel="stylesheet">`, including links declared inside layout macros.
- **Spring route completion** in `<a href="...">` attributes from `@Controller` and `@RestController` mappings.
- **Route controller CodeLens** on `<a href="...">` lines to open the matching controller method.
- **Contextual autocomplete** for directives, built-ins, variables, macro parameters, namespaces and Java object properties.
- **Macro imports**: `<#import "file.ftl" as alias>` / `[#import ...]` with path, alias and namespace member suggestions, including chained imports.
- **Go to definition** (F12 / Ctrl+Click) for macro and function calls, their named arguments, namespace aliases and `#import` paths.
- **Import CodeLens**: on `<#import>` lines, open the imported template or create it when missing.
- **Controller view CodeLens**: on controller return lines, open the corresponding template or create it when missing.
- **Spring Boot**: discovers controllers, maps views to templates and suggests the right `Model`, `ModelMap` and `ModelAndView` attributes for each view.
- **Full square-bracket syntax**: the same completions and namespace navigation as angle-bracket tag syntax.

No code is added to your application. Spring integration is read-only and static.

## Languages and files

| Item | Value |
|---|---|
| Language ID | `ftl` |
| Extensions | `.ftl`, `.ftlh`, `.ftlx` |
| Conflict | Disable highlighting-only extensions for `ftl` to avoid two grammars for the same language ID |

## Supported syntax

FreeMarker has two independent settings:

| Dimension | Supported modes |
|---|---|
| Tags | `angle` (`<#if>`), `square` (`[#if]`) and `auto_detect` |
| Interpolation | `legacy` (`${...}` and `#{...}`), `dollar` (`${...}`) and `square` (`[=...]`) |

Rules followed by the extension:

1. An `#ftl` header at the start of the template fixes the **tag** syntax by the delimiter used in it: `<#ftl>` → angle, `[#ftl]` → square.
2. Without a header, `spring.freemarker.settings.tag_syntax` applies. In `auto_detect`, the first tag found decides. `[=...]` does not count as a tag for that detection.
3. The **interpolation** syntax comes from `spring.freemarker.settings.interpolation_syntax` and is never auto-detected. The FreeMarker 2.3 default is `legacy`.
4. In square interpolation mode, `${...}` is plain text; in dollar mode, `#{...}` is plain text.

Example with square-bracket tags and default interpolation (valid without extra configuration):

```ftl
[#ftl]
[#import "fragments/ui.ftl" as ui]
<ul>
  [#list users as user]
    <li>[@ui.badge text=user.name/] ${user.email?html}</li>
  [/#list]
</ul>
```

To use `[=...]` across the Spring project:

```properties
spring.freemarker.settings.tag_syntax=square_bracket
spring.freemarker.settings.interpolation_syntax=square_bracket
```

## Formatting

Use **Format Document** (`Shift+Alt+F`), **Format Selection** or `editor.formatOnSave` in `.ftl`, `.ftlh` and `.ftlx` files.

- Reindents FreeMarker blocks and macro calls, preserving the template's `<#...>` or `[#...]` syntax.
- Aligns `#else`, `#elseif`, `#case`, `#default`, `#recover` and `#fallback` with their block.
- Also indents HTML elements, including void/self-closing elements and optional end tags such as `<li>` and `<p>`.
- Does not rewrite expressions, strings, attributes or text; preserves whitespace-sensitive regions (`<pre>`, `<textarea>`, `<script>`, `<style>`, comments and `<#noparse>`) and continuation lines of multiline tags.
- Respects the editor's `tabSize` and `insertSpaces` options.

Set `freeMarkerFriend.format.indentHtml` to `false` to indent only FreeMarker directives.

## Extract macro

Select a block in a template and use the lightbulb / `Ctrl+.` → **Extract macro** (or run the `Extract macro` code action from the editor). The extension asks for a macro name and:

- Inserts the new macro at the top of the same file, after `<#ftl>` and imports.
- Replaces the selected block with a call to the new macro.
- Keeps the template's `<#...>` or `[#...]` tag syntax.
- Passes enclosing loop variables, macro parameters and local variables as named macro parameters automatically.

The action is not offered when the selection is empty, cuts through a FreeMarker tag/block, or contains directives that would change behavior (`#nested`, `#return`, `#break`, `#continue`, and macro/function definitions).

## Autocomplete

| Context | Suggestions |
|---|---|
| `<#` / `[#` | directives, with snippets and closing tags matching the file style |
| `?` | string, sequence, hash, number, date and XML built-ins |
| `<@` / `[@` | local macros and macros from imported namespaces |
| `<@alias.` / `[@alias.` | macros in the namespace |
| `${` / `[=...]` / `#{...}` | visible variables: parameters, loops, assigns, aliases, Spring globals and model attributes |
| `alias.` in an expression | functions and values exported by the imported namespace |
| `object.` | inferred Java properties: getters, fields and record components |
| `<#import "` / `[#import "` | workspace template paths and `/spring.ftl` |
| `class="..."` / `class='...'` | CSS classes from local stylesheets linked in project templates |
| `<a href="...">` | Spring MVC routes compatible with GET/HEAD |

Loop variables also propagate types: if `users` is `List<User>`, `<#list users as user>` enables completion for `${user.` and `${user.address.` from the `User` class.

### CSS class completion

Inside HTML `class` attributes, the extension suggests classes from stylesheets referenced by `<link rel="stylesheet" href="...">` in the project's templates, including a layout macro such as:

```ftl
<#macro styles>
  <link rel="stylesheet" href="/css/app.css">
</#macro>
```

Root-relative paths such as `/css/app.css` are resolved against Spring Boot static directories (`src/main/resources/static`, `public`, `resources`, `META-INF/resources`). Local `@import` rules inside linked stylesheets are followed recursively (relative and root-relative paths, with cycle protection), and external or dynamic URLs are ignored. Changes to CSS files or template links are reflected automatically.

### Spring route completion

Inside the `href` attribute of an `<a>` tag, the extension suggests routes discovered from `@Controller` and `@RestController` classes in the project:

```html
<a href="|">Home</a>
```

- Combines class-level `@RequestMapping` prefixes with method-level `@GetMapping`, `@PostMapping`, `@PutMapping`, `@DeleteMapping`, `@PatchMapping` and `@RequestMapping` paths.
- Supports `value =` / `path =`, arrays of paths, string constants and HTTP method filters.
- For links, only GET/HEAD-compatible routes (or `@RequestMapping` without a fixed method) are suggested; POST-only and other methods are excluded.
- Paths with variables such as `/products/{id}` are shown and sorted after static paths.
- External URLs (`http://`, `https://`, `mailto:`), fragments (`#...`) and dynamic values with FreeMarker expressions are left untouched.

Static `<a href="...">` values that match a GET/HEAD-compatible route also show a clickable CodeLens above the anchor line:

```html
Open controller: ProductController#list
<a href="/products">Products</a>
```

Parameterized routes are matched as well (`/products/42` → `/products/{id}`), ignoring query strings and fragments for the match. Clicking the lens opens the Java controller at the mapped method; exterior links, dynamic hrefs and POST-only routes do not show a lens.

### Imports and macros

- Resolves imports relative to the current template and absolute classpath imports (`/fragments/ui.ftl`).
- Indexes `<#macro>`, `<#function>` and namespace variables (`#assign`/`#global`).
- Follows chained imports (`ui.icons.icon`) with cycle protection.
- A macro defined in square-bracket syntax can be called from an angle-bracket file, and vice versa.
- Macros using `<#nested>` are inserted open, with a closing tag and the cursor in the body; others use the self-closing form.
- Only required parameters are included in the snippet; parameters with defaults are omitted.
- `/spring.ftl` has a built-in catalog of Spring Framework macros and functions (forms, messages, bind, `contains`, etc.).

## Go to definition

With F12 or Ctrl+Click in a template:

| Cursor on | Destination |
|---|---|
| `form` in `<@components.form ...>` or `</@components.form>` | `<#macro form ...>` in `components.ftl` (or `[@components.form]` / `[/@components.form]`) |
| `formField` in `<@components.formField ...>` | definition of the `formField` macro |
| `fieldName` in `<@components.formField fieldName="taxId">` | `fieldName` parameter in the macro definition |
| `components` in `<@components.form>` | the `#import` directive that declared the alias, in the current file |
| `icons` in `<@ui.icons.close>` | the `#import` that declared `icons` in the template defining the `ui` namespace |
| `close` in `<@ui.icons.close>` | definition of the `close` macro/function in the source template |
| path in `<#import "../components/components.ftl" as components>` | imported file |
| function in `${ui.initials(user.name)}` or `<#if ui.initials(user.name) == "A">` | `<#function initials ...>` |
| `localFn` in `${localFn(x)}` | local function in the same file |

Resolution uses the alias in effect at the call position, follows chained namespaces, supports opening, closing and self-closing tags, and takes into account unsaved edits in both the current file and target templates open in the editor. For duplicate macros, the last definition wins, matching FreeMarker.

Macros and functions from the embedded `/spring.ftl` have no physical file to open; the `spring` alias still navigates to the import line. Unresolved imports return no destination.

## Import CodeLens

Each `<#import ...>` directive in a template shows a CodeLens above the import line:

```ftl
Open template: fragments/ui.ftl
<#import "../fragments/ui.ftl" as ui>

Create template: fragments/missing.ftl
<#import "../fragments/missing.ftl" as missing>
```

- **Open template** opens an existing imported template.
- **Create template** creates missing directories and the template file inside the project template root, then opens it.
- Relative imports are resolved from the current template; root-relative imports use the configured Freemarker template roots.
- `/spring.ftl` has no physical file and does not show a lens; dynamic or incomplete imports are ignored.

## Spring Boot integration

The extension detects `spring-boot-starter-freemarker` in Maven/Gradle (including versions declared in `libs.versions.toml`) or the presence of `spring.freemarker.*` in configuration.

Configuration considered:

- `spring.freemarker.template-loader-path` (classpath, `classpath*:`, `file:` and lists)
- `spring.freemarker.suffix`
- `spring.freemarker.settings.tag_syntax`
- `spring.freemarker.settings.interpolation_syntax`
- `spring.freemarker.enabled`
- `spring.freemarker.expose-request-attributes`
- `spring.freemarker.expose-session-attributes`
- `spring.freemarker.expose-spring-macro-helpers`

The extension reads `application.properties`, `application.yml`/`yaml` and profile files activated by `spring.profiles.active`.

### Recognized controllers

- Classes annotated with `@Controller` (not `@RestController`).
- Methods with `@RequestMapping`, `@GetMapping`, `@PostMapping`, `@PutMapping`, `@DeleteMapping` or `@PatchMapping`.
- Views returned as a literal `String`, a `static final String` constant, or `ModelAndView("view")` / `new ModelAndView("view")`.
- `redirect:` and `forward:` views are ignored.
- Model through `model.addAttribute("name", value)`, `model.addAttribute(object)`, `ModelMap`, `ModelAndView.addObject(...)`.
- `@ModelAttribute` parameters and methods, including the name derived from the type.
- Types inferred from fields, parameters, local variables with generics (`List<User> users = ...`) and `new Type()`.
- Java class properties from getters (`getX`/`isX`), fields and `record` components.

A controller's attributes appear only in the templates matching its views. With `expose-spring-macro-helpers=true`, `springMacroRequestContext` is suggested; `Request` and `Session` appear according to the exposure flags.

### Controller view CodeLens

On each recognized controller view return (`return "company/check-slug";`, a view constant or `ModelAndView("...")`), the extension shows a CodeLens on the line of the view expression:

- **Open view: `users/list.ftl`** — opens the existing template.
- **Create view: `reports/index.ftl`** — creates the missing parent directories and template file at the configured template loader root, then opens it.

The target follows `spring.freemarker.template-loader-path` and `spring.freemarker.suffix`. Unsaved edits in the open controller are reflected, and `redirect:`/`forward:` views are ignored.

### Static analysis limitations

- It does not run the application or query a running server.
- Dynamically built views using concatenation, ternaries or helper methods may not be recognized.
- Generated classes (Lombok without fields/getters in source), Kotlin and controller inheritance are not analyzed.
- Templates inside dependency JARs are not indexed; the exception is the built-in `spring.ftl` catalog.
- Custom view resolvers and configuration coming from environment variables at runtime are not known.
- In multi-module projects, controllers are linked to templates in the same module with its own build file.
- There is no "unknown variable" diagnostic: the model may have dynamic attributes, so a missing suggestion does not mean an error.
- In expressions inside tags, `<`/`>` comparisons must be parenthesized (for example, `(count > 0)`) or use `lt`/`gt`. Highlighting and the tolerant parser close the tag at the first `>` outside parentheses, as is common in TextMate grammars.
- Autocomplete does not enter interpolations inside a string literal in an expression (`"Hello ${user.name}"` inside an `#assign`, for example).

For cases that cannot be inferred, declare attributes manually in `freeMarkerFriend.spring.extraModelAttributes`.

## Emmet

The extension contributes this default:

```json
"emmet.includeLanguages": { "ftl": "html" }
```

This does not change your `settings.json` and can be overridden. If another setting replaces the value, run the command **FreeMarkerFriend: Enable Emmet for FTL templates** to write it again. Expansion works between directives, inside HTML attributes and around `${...}`.

## Settings

| Setting | Default | Description |
|---|---|---|
| `freeMarkerFriend.spring.enabled` | `true` | Enables static Spring Boot integration |
| `freeMarkerFriend.spring.controllerCodeLens` | `true` | Shows `Open view` / `Create view` CodeLens on controller return lines |
| `freeMarkerFriend.format.indentHtml` | `true` | Indents HTML elements together with FreeMarker directives when formatting |
| `freeMarkerFriend.additionalTemplateRoots` | `[]` | Extra directories for resolving absolute imports and indexing templates |
| `freeMarkerFriend.spring.extraModelAttributes` | `[]` | Extra attributes by view glob |

Example:

```json
{
  "freeMarkerFriend.additionalTemplateRoots": ["src/main/resources/shared-templates"],
  "freeMarkerFriend.spring.extraModelAttributes": [
    { "views": "users/**", "name": "currentYear", "type": "java.lang.Integer" },
    { "views": "admin/**", "name": "menu", "type": "com.example.Menu" }
  ]
}
```

## Development

Requirements: Node.js 20+ and VS Code 1.90+.

```bash
npm install
npm run build        # generates dist/extension.js and dist/server.js
npm run typecheck
npm test             # build + unit and in-process LSP tests
npm run test:integration  # opens a VS Code window with the Spring fixture
npm run package      # generates the .vsix with vsce
```

The integration test uses the installed VS Code binary; set `VSCODE_BIN` to point to another executable and use `xvfb-run` in environments without a display.

The configured publisher is `caonUlisses` (Ulisses Caon), the same as the `phplt` extension. To publish a new version to the Marketplace, authenticate with an account token and run:

```bash
npx vsce publish --no-dependencies
```

The public repository is configured in `package.json` (`https://github.com/caonUlisses/freemarkerfriend`), so `vsce` can rewrite relative links and images in the README, including the logo above.

To debug manually, open the project in VS Code and use the **Run Extension** launch configuration (F5). The fixture in `fixtures/sample-spring` contains controllers, templates and `#import` examples.

### Architecture

```
src/
  core/
    parser.ts         tolerant FTL lexer/parser (tags, interpolations, imports, macros, variables)
    syntax.ts         tag/interpolation syntax resolution (header, configuration, auto)
    repository.ts     template imports and namespace resolution
    completion.ts     contextual completion engine
    definitions.ts    go to definition resolution (macros, functions, aliases, imports)
    catalog.ts        directives, built-ins and special variables
    springFtl.ts      embedded spring.ftl signatures
    spring/
      java.ts         lightweight controller and Java class analysis
      types.ts        Java type/property index
      bindings.ts     view → template → attributes mapping
      config.ts       application.properties/YAML and template loader paths
  server/
    workspace.ts      workspace index, Spring projects and watchers
  server.ts           LSP server (stdio)
  client/extension.ts VS Code client
  protocol.ts         shared settings
syntaxes/             base TextMate grammar + injection for HTML
```

The LSP server is bundled with esbuild and does not depend on `node_modules` at install time.

## License

MIT. See the `LICENSE` file included in the package.
