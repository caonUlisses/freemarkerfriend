# Changelog

## 0.1.0

Primeira versão.

- Linguagem `ftl` para `.ftl`, `.ftlh` e `.ftlx`, com gramática TextMate para tags em ângulo e colchetes, interpolações `$ {}`, `# {}` e `[=...]`, built-ins, macros, comentários e HTML embutido.
- Injeção de FTL dentro de atributos HTML.
- Emmet habilitado por padrão para `ftl → html`, com comando para reativar o mapeamento.
- Servidor LSP com autocomplete de diretivas, built-ins, variáveis, macros, funções, namespaces e caminhos de import.
- Suporte completo a `<#import ...>` e `[#import ...]`, incluindo imports encadeados, ciclos, aliases e catálogo embutido de `/spring.ftl`.
- Resolução de sintaxe por cabeçalho `#ftl`, configuração do Spring e `auto_detect`; interpolação legacy, dollar e square bracket.
- Integração estática com `spring-boot-starter-freemarker`: descoberta de projeto, configuração properties/YAML com perfis, mapeamento de controllers para views e attributes do modelo.
- Completion de propriedades Java com inferência de tipos genéricos e variáveis de loop.
- Go to definition para chamadas de macro (`<@alias.macro>`, `[@alias.macro]`, tags de fechamento e chamadas locais), argumentos nomeados, funções em expressões, aliases de namespace e caminhos de `#import`/`#include`.
- Configurações `freeMarkerFriend.spring.enabled`, `freeMarkerFriend.spring.extraModelAttributes` e `freeMarkerFriend.additionalTemplateRoots`.
- Identidade de publicação `caonUlisses.freemarker-friend`, ícone próprio (128×128) e banner escuro alinhado à identidade visual.
