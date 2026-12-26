![FreeMarkerFriend](images/logo.png)

# FreeMarkerFriend

[Instalar no VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=caonUlisses.freemarker-friend) · `caonUlisses.freemarker-friend` · [Repositório no GitHub](https://github.com/caonUlisses/freemarkerfriend)

Extensão para VS Code com suporte de primeira classe a templates FreeMarker em projetos Spring Boot. Oferece destaque de sintaxe, Emmet, autocomplete de diretivas, built-ins, macros e attributes do `Model`, além de **Go to definition** e integração estática com controllers Spring.

Funciona também em projetos que usam FreeMarker sem Spring.

## Instalação

- Pelo Marketplace: [caonUlisses.freemarker-friend](https://marketplace.visualstudio.com/items?itemName=caonUlisses.freemarker-friend)
- Ou pela linha de comando:

```bash
code --install-extension caonUlisses.freemarker-friend
```

## Recursos

- **Destaque de sintaxe** para `<#...>` e `[#...]`, `${...}`, `#{...}` e `[=...]`, comentários, strings, built-ins e macros, com HTML/CSS/JS embutidos.
- **Emmet** habilitado automaticamente para arquivos FTL (`ftl → html`).
- **Autocomplete contextual** de diretivas, built-ins, variáveis, parâmetros de macro, namespaces e propriedades de objetos Java.
- **Imports de macros**: `<#import "arquivo.ftl" as alias>` / `[#import ...]` com sugestão de caminho, alias e membros do namespace, incluindo imports encadeados.
- **Go to definition** (F12 / Ctrl+Click) para chamadas de macro e função, seus argumentos nomeados, aliases de namespace e caminhos de `#import`.
- **Spring Boot**: descobre controllers, mapeia views para templates e sugere os attributes do `Model`, `ModelMap` e `ModelAndView` corretos para cada view.
- **Sintaxe de colchetes completa**: mesmas completions e navegação de namespaces que a sintaxe de tags em ângulo.

Nenhum código é adicionado à sua aplicação. A integração com Spring é somente leitura e estática.

## Linguagens e arquivos

| Item | Valor |
|---|---|
| Language ID | `ftl` |
| Extensões | `.ftl`, `.ftlh`, `.ftlx` |
| Conflito | Desative extensões somente de coloração para `ftl`, para evitar duas gramáticas para o mesmo language id |

## Sintaxe suportada

FreeMarker tem duas configurações independentes:

| Dimensão | Modos suportados |
|---|---|
| Tags | `angle` (`<#if>`), `square` (`[#if]`) e `auto_detect` |
| Interpolação | `legacy` (`${...}` e `#{...}`), `dollar` (`${...}`) e `square` (`[=...]`) |

Regras seguidas pela extensão:

1. Um cabeçalho `#ftl` no início do template fixa a sintaxe das **tags** pelo delimitador usado nele: `<#ftl>` → angle, `[#ftl]` → square.
2. Sem cabeçalho, vale `spring.freemarker.settings.tag_syntax`. Em `auto_detect`, o primeiro tag encontrado decide. `[=...]` não conta como tag para essa detecção.
3. A sintaxe de **interpolação** vem de `spring.freemarker.settings.interpolation_syntax` e nunca é autodetectada. O padrão do FreeMarker 2.3 é `legacy`.
4. Em modo `square` de interpolação, `${...}` é texto comum; em modo `dollar`, `#{...}` é texto comum.

Exemplo com tags em colchetes e interpolação padrão (válido sem configuração extra):

```ftl
[#ftl]
[#import "fragments/ui.ftl" as ui]
<ul>
  [#list users as user]
    <li>[@ui.badge text=user.name/] ${user.email?html}</li>
  [/#list]
</ul>
```

Para usar `[=...]` em todo o projeto Spring:

```properties
spring.freemarker.settings.tag_syntax=square_bracket
spring.freemarker.settings.interpolation_syntax=square_bracket
```

## Autocomplete

| Contexto | Sugestões |
|---|---|
| `<#` / `[#` | diretivas, com snippet e fechamento corretos para o estilo do arquivo |
| `?` | built-ins de string, sequência, hash, número, data e XML |
| `<@` / `[@` | macros locais e macros de namespaces importados |
| `<@alias.` / `[@alias.` | macros do namespace |
| `${` / `[=...]` / `#{...}` | variáveis visíveis: parâmetros, loops, assigns, aliases, globais Spring e attributes do modelo |
| `alias.` em expressão | funções e valores exportados pelo namespace importado |
| `objeto.` | propriedades Java inferidas: getters, campos e componentes de record |
| `<#import "` / `[#import "` | caminhos de templates do workspace e `/spring.ftl` |

Variáveis de loop também propagam tipo: se `users` é `List<User>`, `<#list users as user>` permite completar `${user.` e `${user.address.` a partir da classe `User`.

### Imports e macros

- Resolve imports relativos ao template atual e imports absolutos de classpath (`/fragments/ui.ftl`).
- Indexa `<#macro>`, `<#function>` e variáveis de namespace (`#assign`/`#global`).
- Segue imports encadeados (`ui.icons.icon`) com proteção contra ciclos.
- Uma macro definida em sintaxe de colchetes pode ser chamada de um arquivo em sintaxe de ângulo, e vice-versa.
- Macros que usam `<#nested>` são inseridas abertas, com fechamento e cursor no corpo; as demais usam a forma autocontida.
- Só parâmetros obrigatórios são inseridos no snippet; parâmetros com valor padrão são omitidos.
- `/spring.ftl` tem catálogo embutido com as macros e funções do Spring Framework (formulários, mensagens, bind, `contains` etc.).

## Go to definition

Com F12 ou Ctrl+Click em um template:

| Cursor sobre | Destino |
|---|---|
| `form` em `<@components.form ...>` ou `</@components.form>` | `<#macro form ...>` em `components.ftl` (ou `[@components.form]` / `[/@components.form]`) |
| `formField` em `<@components.formField ...>` | definição da macro `formField` |
| `fieldName` em `<@components.formField fieldName="taxId">` | parâmetro `fieldName` na definição da macro |
| `components` em `<@components.form>` | diretiva `#import` que declarou o alias, no arquivo atual |
| `icons` em `<@ui.icons.close>` | `#import` que declarou `icons` no template que define o namespace `ui` |
| `close` em `<@ui.icons.close>` | definição da macro/função `close` no template de origem |
| caminho em `<#import "../components/components.ftl" as components>` | arquivo importado |
| função em `${ui.initials(user.name)}` ou `<#if ui.initials(user.name) == "A">` | `<#function initials ...>` |
| `localFn` em `${localFn(x)}` | função local no mesmo arquivo |

A resolução usa o alias em vigor na posição da chamada, segue namespaces encadeados, suporta tags de abertura, fechamento e autocontidas e considera edições ainda não salvas tanto no arquivo atual quanto nos templates de destino abertos no editor. Em macros duplicadas, a última definição vence, como no FreeMarker.

Macros e funções do `/spring.ftl` embutido não têm arquivo físico para abrir; o alias `spring` continua levando à linha do import. Imports não resolvidos não retornam destino.

## Integração com Spring Boot

A extensão detecta o `spring-boot-starter-freemarker` no Maven/Gradle (incluindo versões declaradas em `libs.versions.toml`) ou a presença de `spring.freemarker.*` na configuração.

Configuração considerada:

- `spring.freemarker.template-loader-path` (classpath, `classpath*:`, `file:` e listas)
- `spring.freemarker.suffix`
- `spring.freemarker.settings.tag_syntax`
- `spring.freemarker.settings.interpolation_syntax`
- `spring.freemarker.enabled`
- `spring.freemarker.expose-request-attributes`
- `spring.freemarker.expose-session-attributes`
- `spring.freemarker.expose-spring-macro-helpers`

São lidos `application.properties`, `application.yml`/`yaml` e arquivos de perfil ativados por `spring.profiles.active`.

### Controllers reconhecidos

- Classes anotadas com `@Controller` (não `@RestController`).
- Métodos com `@RequestMapping`, `@GetMapping`, `@PostMapping`, `@PutMapping`, `@DeleteMapping` ou `@PatchMapping`.
- Views retornadas como `String` literal, constante `static final String`, ou `ModelAndView("view")` / `new ModelAndView("view")`.
- Views `redirect:` e `forward:` são ignoradas.
- Modelo via `model.addAttribute("nome", valor)`, `model.addAttribute(objeto)`, `ModelMap`, `ModelAndView.addObject(...)`.
- Parâmetros e métodos `@ModelAttribute`, incluindo o nome derivado do tipo.
- Tipos inferidos de campos, parâmetros, variáveis locais com genéricos (`List<User> users = ...`) e `new Tipo()`.
- Propriedades de classes Java a partir de getters (`getX`/`isX`), campos e componentes de `record`.

Os attributes de um controller aparecem somente nos templates correspondentes às suas views. Com `expose-spring-macro-helpers=true`, `springMacroRequestContext` é sugerido; `Request` e `Session` aparecem conforme as flags de exposição.

### Limitações da análise estática

- Não executa a aplicação nem consulta um servidor em execução.
- Views montadas dinamicamente, com concatenação, ternários ou métodos auxiliares podem não ser reconhecidas.
- Classes geradas (Lombok sem campos/getters no fonte), Kotlin e herança de controllers não são analisadas.
- Templates dentro de JARs de dependências não são indexados; a exceção é o catálogo embutido de `spring.ftl`.
- Resolvers de view próprios e configuração vinda de variáveis de ambiente em tempo de execução não são conhecidos.
- Em projetos multi-módulo, controllers são ligados a templates do mesmo módulo com build file próprio.
- Não há diagnóstico de “variável inexistente”: o modelo pode ter attributes dinâmicos, então a ausência de uma sugestão não significa erro.
- Em expressões dentro de tags, comparações com `<`/`>` devem ficar entre parênteses (por exemplo, `(count > 0)`) ou usar `lt`/`gt`. O destaque e o parser tolerante encerram o tag no primeiro `>` fora de parênteses, como é comum em gramáticas TextMate.
- O autocomplete não entra em interpolações dentro de string literal de uma expressão (`"Olá ${user.name}"` dentro de um `#assign`, por exemplo).

Para casos não inferíveis, declare attributes manualmente em `freeMarkerFriend.spring.extraModelAttributes`.

## Emmet

A extensão contribui como default:

```json
"emmet.includeLanguages": { "ftl": "html" }
```

Isso não altera seu `settings.json` e pode ser sobrescrito. Se outra configuração substituir o valor, execute o comando **FreeMarkerFriend: Ativar Emmet para templates FTL** para gravá-lo novamente. A expansão funciona entre diretivas, em atributos HTML e ao redor de `${...}`.

## Configurações

| Configuração | Padrão | Descrição |
|---|---|---|
| `freeMarkerFriend.spring.enabled` | `true` | Ativa a integração estática com Spring Boot |
| `freeMarkerFriend.additionalTemplateRoots` | `[]` | Diretórios extras para resolver imports absolutos e indexar templates |
| `freeMarkerFriend.spring.extraModelAttributes` | `[]` | Attributes extras por glob de view |

Exemplo:

```json
{
  "freeMarkerFriend.additionalTemplateRoots": ["src/main/resources/shared-templates"],
  "freeMarkerFriend.spring.extraModelAttributes": [
    { "views": "users/**", "name": "currentYear", "type": "java.lang.Integer" },
    { "views": "admin/**", "name": "menu", "type": "com.example.Menu" }
  ]
}
```

## Desenvolvimento

Requisitos: Node.js 20+ e VS Code 1.90+.

```bash
npm install
npm run build        # gera dist/extension.js e dist/server.js
npm run typecheck
npm test             # build + testes unitários e LSP em processo
npm run test:integration  # abre uma janela do VS Code com o fixture Spring
npm run package      # gera o .vsix com vsce
```

O teste de integração usa o binário do VS Code instalado; defina `VSCODE_BIN` para apontar para outro executável e use `xvfb-run` em ambientes sem display.

O publisher configurado é `caonUlisses` (Ulisses Caon), o mesmo da extensão `phplt`. Para publicar uma nova versão no Marketplace, autentique-se com um token da conta e execute:

```bash
npx vsce publish --no-dependencies
```

O repositório público está configurado em `package.json` (`https://github.com/caonUlisses/freemarkerfriend`); por isso o `vsce` consegue reescrever links e imagens relativas do README, incluindo o logo acima.

Para depurar manualmente, abra o projeto no VS Code e use a configuração de launch **Run Extension** (F5). O fixture em `fixtures/sample-spring` contém controllers, templates e exemplos de `#import`.

### Arquitetura

```
src/
  core/
    parser.ts         lexer/parser tolerante FTL (tags, interpolações, imports, macros, variáveis)
    syntax.ts         resolução de tag/interpolation syntax (cabeçalho, configuração, auto)
    repository.ts     resolução de imports e namespaces de templates
    completion.ts     motor de completions contextual
    definitions.ts    resolução de go to definition (macros, funções, aliases, imports)
    catalog.ts        diretivas, built-ins e variáveis especiais
    springFtl.ts      assinaturas embutidas de spring.ftl
    spring/
      java.ts         análise leve de controllers e classes Java
      types.ts        índice de tipos/propriedades Java
      bindings.ts     mapeamento view → template → attributes
      config.ts       application.properties/YAML e template loader paths
  server/
    workspace.ts      índice do workspace, projetos Spring e watchers
  server.ts           servidor LSP (stdio)
  client/extension.ts cliente VS Code
  protocol.ts         configurações compartilhadas
syntaxes/             gramática TextMate base + injeção para HTML
```

O servidor LSP é empacotado com esbuild e não depende de `node_modules` na instalação.

## Licença

MIT. Consulte o arquivo `LICENSE` incluído no pacote.
