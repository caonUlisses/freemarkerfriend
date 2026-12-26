/**
 * Catálogos de diretivas, built-ins e variáveis especiais do FreeMarker.
 *
 * As descrições são curtas e servem para documentação no completion. A lista
 * de built-ins cobre os principais operadores de 2.3.x; nomes desconhecidos
 * continuam sendo texto válido no template.
 */

export type SyntaxTagStyle = 'angle' | 'square';

export interface DirectiveDoc {
  name: string;
  /** Texto inserido depois de `<#` ou `[#`. Pode conter placeholders de snippet. */
  body: string;
  /** Nome da tag de fechamento; ausente em diretivas sem corpo. */
  close?: string;
  description: string;
  category: string;
}

const BLOCK = 'Blocos';
const FLOW = 'Controle de fluxo';
const VAR = 'Variáveis';
const REUSE = 'Reuso';
const OUTPUT = 'Saída e escape';
const MISC = 'Diversos';

export const DIRECTIVES: DirectiveDoc[] = [
  { name: 'if', body: 'if ${1:condicao}', close: 'if', category: FLOW, description: 'Executa o bloco quando a condição é verdadeira.' },
  { name: 'elseif', body: 'elseif ${1:condicao}', category: FLOW, description: 'Nova condição em uma cadeia if/elseif.' },
  { name: 'else', body: 'else', category: FLOW, description: 'Bloco alternativo do if.' },
  { name: 'list', body: 'list ${1:sequencia} as ${2:item}', close: 'list', category: FLOW, description: 'Percorre uma sequência ou hash.' },
  { name: 'elseif', body: 'elseif ${1:condicao}', category: FLOW, description: 'Nova condição em uma cadeia if/elseif.' },
  { name: 'switch', body: 'switch ${1:valor}', close: 'switch', category: FLOW, description: 'Seleciona um bloco case.' },
  { name: 'case', body: 'case ${1:valor}', category: FLOW, description: 'Caso do switch.' },
  { name: 'default', body: 'default', category: FLOW, description: 'Caso padrão do switch.' },
  { name: 'break', body: 'break', category: FLOW, description: 'Interrompe um loop ou switch.' },
  { name: 'continue', body: 'continue', category: FLOW, description: 'Pula para a próxima iteração do loop.' },

  { name: 'assign', body: 'assign ${1:nome} = ${2:valor}', category: VAR, description: 'Cria ou atualiza uma variável no namespace.' },
  { name: 'global', body: 'global ${1:nome} = ${2:valor}', category: VAR, description: 'Cria ou atualiza uma variável global.' },
  { name: 'local', body: 'local ${1:nome} = ${2:valor}', category: VAR, description: 'Cria uma variável local no escopo atual.' },

  { name: 'macro', body: 'macro ${1:nome}', close: 'macro', category: REUSE, description: 'Define uma macro reutilizável.' },
  { name: 'function', body: 'function ${1:nome}(${2:argumentos})', close: 'function', category: REUSE, description: 'Define uma função que retorna um valor.' },
  { name: 'nested', body: 'nested', category: REUSE, description: 'Renderiza o conteúdo aninhado na chamada da macro.' },
  { name: 'return', body: 'return ${1:valor}', category: REUSE, description: 'Retorna um valor de uma função ou encerra uma macro.' },
  { name: 'import', body: 'import "${1:caminho.ftl}" as ${2:alias}', category: REUSE, description: 'Importa macros/funções de outro template em um namespace.' },
  { name: 'include', body: 'include "${1:caminho.ftl}"', category: REUSE, description: 'Inclui outro template no ponto atual.' },

  { name: 'compress', body: 'compress', close: 'compress', category: OUTPUT, description: 'Remove espaços em branco desnecessários da saída.' },
  { name: 'escape', body: 'escape ${1:"HTML"}', close: 'escape', category: OUTPUT, description: 'Aplica escape à saída do bloco.' },
  { name: 'noescape', body: 'noescape', close: 'noescape', category: OUTPUT, description: 'Suspende o escape da saída do bloco.' },
  { name: 'autoesc', body: 'autoesc', close: 'autoesc', category: OUTPUT, description: 'Ativa auto-escape no bloco.' },
  { name: 'noautoesc', body: 'noautoesc', close: 'noautoesc', category: OUTPUT, description: 'Desativa auto-escape no bloco.' },
  { name: 'outputformat', body: 'outputformat "${1:HTML}"', category: OUTPUT, description: 'Define o formato de saída do bloco.' },
  { name: 'noparse', body: 'noparse', close: 'noparse', category: OUTPUT, description: 'Emite o conteúdo sem interpretar FTL.' },
  { name: 'flush', body: 'flush', category: OUTPUT, description: 'Força o envio do buffer de saída.' },
  { name: 't', body: 't', category: OUTPUT, description: 'Transforma o bloco (legado).' },
  { name: 'lt', body: 'lt', category: OUTPUT, description: 'Transforma o bloco (legado).' },
  { name: 'rt', body: 'rt', category: OUTPUT, description: 'Transforma o bloco (legado).' },
  { name: 'nt', body: 'nt', category: OUTPUT, description: 'Transforma o bloco (legado).' },

  { name: 'attempt', body: 'attempt', close: 'attempt', category: MISC, description: 'Executa o bloco capturando erros de execução.' },
  { name: 'recover', body: 'recover', category: MISC, description: 'Trata o erro de um bloco attempt.' },
  { name: 'fallback', body: 'fallback', category: MISC, description: 'Bloco alternativo de attempt.' },
  { name: 'setting', body: 'setting ${1:nome} = ${2:valor}', category: MISC, description: 'Altera uma configuração do parser para este template.' },
  { name: 'ftl', body: 'ftl', category: MISC, description: 'Cabeçalho com informações do template.' },
  { name: 'stop', body: 'stop', category: MISC, description: 'Interrompe o processamento com erro.' },
  { name: 'visit', body: 'visit ${1:no}', category: MISC, description: 'Visita um nó XML (legado).' },
  { name: 'recurse', body: 'recurse ${1:no}', category: MISC, description: 'Processa recursivamente um nó XML (legado).' }
];

// A lista acima tem "elseif" duplicado por engano de agrupamento; removemos
// duplicatas preservando a primeira ocorrência.
const seenDirective = new Set<string>();
export const DIRECTIVE_CATALOG: DirectiveDoc[] = DIRECTIVES.filter(d => {
  if (seenDirective.has(d.name)) return false;
  seenDirective.add(d.name);
  return true;
});

export const DIRECTIVE_BY_NAME = new Map(DIRECTIVE_CATALOG.map(d => [d.name, d]));

export function directiveSnippet(doc: DirectiveDoc, style: SyntaxTagStyle): string {
  if (!doc.close) return doc.body;
  if (style === 'angle') {
    return `${doc.body}>\n\t$0\n</#${doc.close}>`;
  }
  return `${doc.body}]\n\t$0\n[/#${doc.close}]`;
}

export function directiveSignature(style: SyntaxTagStyle): string {
  return style === 'angle' ? '<#diretiva ...>' : '[#diretiva ...]';
}

export interface BuiltinDoc {
  name: string;
  description: string;
  category: string;
  /** Texto de snippet opcional; por padrão insere apenas o nome. */
  snippet?: string;
}

const STRING = 'String';
const SEQUENCE = 'Sequência';
const HASH = 'Hash';
const NUMBER = 'Número';
const DATE = 'Data/hora';
const BOOLEAN = 'Booleano';
const TYPE = 'Tipo e conteúdo';
const XML = 'XML e saída';

export const BUILTIN_CATALOG: BuiltinDoc[] = [
  // Strings
  { name: 'boolean', category: STRING, description: 'Converte para booleano.' },
  { name: 'cap_first', category: STRING, description: 'Primeira letra em maiúscula.' },
  { name: 'capitalize', category: STRING, description: 'Primeira letra de cada palavra em maiúscula.' },
  { name: 'chop_linebreak', category: STRING, description: 'Remove a quebra de linha final.' },
  { name: 'contains', category: STRING, description: 'Verifica se a string contém outra.', snippet: 'contains(${1:"texto"})' },
  { name: 'date', category: DATE, description: 'Interpreta a string como data.' },
  { name: 'datetime', category: DATE, description: 'Interpreta a string como data e hora.' },
  { name: 'ends_with', category: STRING, description: 'Verifica se termina com o sufixo.', snippet: 'ends_with(${1:"sufixo"})' },
  { name: 'ensure_ends_with', category: STRING, description: 'Garante o sufixo.', snippet: 'ensure_ends_with(${1:"sufixo"})' },
  { name: 'ensure_starts_with', category: STRING, description: 'Garante o prefixo.', snippet: 'ensure_starts_with(${1:"prefixo"})' },
  { name: 'esc', category: XML, description: 'Aplica escape conforme o formato de saída.' },
  { name: 'groups', category: SEQUENCE, description: 'Resultado de matches: grupos encontrados.' },
  { name: 'html', category: XML, description: 'Aplica escape HTML.' },
  { name: 'index_of', category: STRING, description: 'Posição da primeira ocorrência.', snippet: 'index_of(${1:"texto"})' },
  { name: 'j_string', category: STRING, description: 'Escapa como literal Java.' },
  { name: 'js_string', category: STRING, description: 'Escapa como literal JavaScript.' },
  { name: 'json_string', category: STRING, description: 'Escapa como literal JSON.' },
  { name: 'keep_after', category: STRING, description: 'Mantém o texto após o delimitador.', snippet: 'keep_after(${1:"texto"})' },
  { name: 'keep_after_last', category: STRING, description: 'Mantém o texto após a última ocorrência.', snippet: 'keep_after_last(${1:"texto"})' },
  { name: 'keep_before', category: STRING, description: 'Mantém o texto antes do delimitador.', snippet: 'keep_before(${1:"texto"})' },
  { name: 'keep_before_last', category: STRING, description: 'Mantém o texto antes da última ocorrência.', snippet: 'keep_before_last(${1:"texto"})' },
  { name: 'last_index_of', category: STRING, description: 'Posição da última ocorrência.', snippet: 'last_index_of(${1:"texto"})' },
  { name: 'left_pad', category: STRING, description: 'Alinha à direita completando com espaços.', snippet: 'left_pad(${1:10})' },
  { name: 'length', category: STRING, description: 'Tamanho da string.' },
  { name: 'lower_case', category: STRING, description: 'Converte para minúsculas.' },
  { name: 'matches', category: STRING, description: 'Testa a string contra uma expressão regular.', snippet: 'matches(${1:"regex"})' },
  { name: 'no_esc', category: XML, description: 'Não aplica escape.' },
  { name: 'number', category: STRING, description: 'Converte a string para número.' },
  { name: 'replace', category: STRING, description: 'Substitui ocorrências.', snippet: 'replace(${1:"antigo"}, ${2:"novo"})' },
  { name: 'right_pad', category: STRING, description: 'Alinha à esquerda completando com espaços.', snippet: 'right_pad(${1:10})' },
  { name: 'remove_beginning', category: STRING, description: 'Remove o prefixo se presente.', snippet: 'remove_beginning(${1:"prefixo"})' },
  { name: 'remove_ending', category: STRING, description: 'Remove o sufixo se presente.', snippet: 'remove_ending(${1:"sufixo"})' },
  { name: 'rtf', category: XML, description: 'Aplica escape RTF.' },
  { name: 'split', category: SEQUENCE, description: 'Divide a string em uma sequência.', snippet: 'split(${1:" "})' },
  { name: 'starts_with', category: STRING, description: 'Verifica se começa com o prefixo.', snippet: 'starts_with(${1:"prefixo"})' },
  { name: 'string', category: STRING, description: 'Converte o valor para string.' },
  { name: 'substring', category: STRING, description: 'Extrai uma parte da string.', snippet: 'substring(${1:0})' },
  { name: 'trim', category: STRING, description: 'Remove espaços no início e no fim.' },
  { name: 'trim_to_null', category: STRING, description: 'Como trim, mas string vazia vira null.' },
  { name: 'blank_to_null', category: STRING, description: 'String em branco vira null.' },
  { name: 'uncap_first', category: STRING, description: 'Primeira letra em minúscula.' },
  { name: 'upper_case', category: STRING, description: 'Converte para maiúsculas.' },
  { name: 'url', category: STRING, description: 'Codifica para URL.' },
  { name: 'url_path', category: STRING, description: 'Codifica para caminho de URL.' },
  { name: 'word_list', category: SEQUENCE, description: 'Lista as palavras da string.' },
  { name: 'xhtml', category: XML, description: 'Aplica escape XHTML.' },
  { name: 'xml', category: XML, description: 'Aplica escape XML.' },
  { name: 'truncate', category: STRING, description: 'Limita o tamanho da string.', snippet: 'truncate(${1:50})' },
  { name: 'indent', category: STRING, description: 'Indenta as linhas da string.', snippet: 'indent(${1:4})' },
  { name: 'html_escape', category: XML, description: 'Alias de ?html em versões antigas.' },

  // Sequências
  { name: 'chunk', category: SEQUENCE, description: 'Divide a sequência em grupos.', snippet: 'chunk(${1:3})' },
  { name: 'drop_while', category: SEQUENCE, description: 'Descarta itens enquanto o predicado for verdadeiro.', snippet: 'drop_while(${1:item -> ...})' },
  { name: 'filter', category: SEQUENCE, description: 'Filtra a sequência com um lambda.', snippet: 'filter(${1:item -> ...})' },
  { name: 'first', category: SEQUENCE, description: 'Primeiro item da sequência.' },
  { name: 'groups', category: SEQUENCE, description: 'Agrupa itens por uma chave.', snippet: 'groups(${1:item -> ...})' },
  { name: 'join', category: SEQUENCE, description: 'Junta os itens em uma string.', snippet: 'join(${1:", "})' },
  { name: 'last', category: SEQUENCE, description: 'Último item da sequência.' },
  { name: 'map', category: SEQUENCE, description: 'Transforma cada item com um lambda.', snippet: 'map(${1:item -> ...})' },
  { name: 'min', category: SEQUENCE, description: 'Menor item da sequência.' },
  { name: 'max', category: SEQUENCE, description: 'Maior item da sequência.' },
  { name: 'reverse', category: SEQUENCE, description: 'Inverte a sequência.' },
  { name: 'seq_contains', category: SEQUENCE, description: 'Verifica se a sequência contém o valor.', snippet: 'seq_contains(${1:valor})' },
  { name: 'seq_index_of', category: SEQUENCE, description: 'Índice da primeira ocorrência.', snippet: 'seq_index_of(${1:valor})' },
  { name: 'seq_last_index_of', category: SEQUENCE, description: 'Índice da última ocorrência.', snippet: 'seq_last_index_of(${1:valor})' },
  { name: 'size', category: SEQUENCE, description: 'Quantidade de itens.' },
  { name: 'sort', category: SEQUENCE, description: 'Ordena a sequência.' },
  { name: 'sort_by', category: SEQUENCE, description: 'Ordena por uma chave.', snippet: 'sort_by(${1:item -> ...})' },
  { name: 'take_while', category: SEQUENCE, description: 'Mantém itens enquanto o predicado for verdadeiro.', snippet: 'take_while(${1:item -> ...})' },
  { name: 'sequence', category: SEQUENCE, description: 'Converte para sequência.' },
  { name: 'item_cycle', category: SEQUENCE, description: 'Alterna itens do ciclo conforme o índice do loop.' },
  { name: 'item_parity', category: SEQUENCE, description: 'Retorna "odd" ou "even" conforme o índice.' },
  { name: 'item_parity_cap', category: SEQUENCE, description: 'Como item_parity, com inicial maiúscula.' },

  // Hash
  { name: 'keys', category: HASH, description: 'Chaves do hash.' },
  { name: 'values', category: HASH, description: 'Valores do hash.' },
  { name: 'map', category: HASH, description: 'Transforma os valores do hash com um lambda.' },
  { name: 'filter', category: HASH, description: 'Filtra as entradas do hash com um lambda.' },

  // Números
  { name: 'abs', category: NUMBER, description: 'Valor absoluto.' },
  { name: 'c', category: NUMBER, description: 'Formata como número computacional (sem separadores).' },
  { name: 'ceiling', category: NUMBER, description: 'Arredonda para cima.' },
  { name: 'floor', category: NUMBER, description: 'Arredonda para baixo.' },
  { name: 'int', category: NUMBER, description: 'Parte inteira do número.' },
  { name: 'round', category: NUMBER, description: 'Arredonda para o inteiro mais próximo.' },
  { name: 'is_infinite', category: NUMBER, description: 'Verifica se é infinito.' },
  { name: 'is_nan', category: NUMBER, description: 'Verifica se não é um número.' },
  { name: 'lower_abc', category: NUMBER, description: 'Converte 1, 2, 3... em a, b, c...' },
  { name: 'upper_abc', category: NUMBER, description: 'Converte 1, 2, 3... em A, B, C...' },

  // Datas
  { name: 'iso_utc', category: DATE, description: 'Formata em ISO 8601 UTC.' },
  { name: 'iso_local', category: DATE, description: 'Formata em ISO 8601 local.' },
  { name: 'iso_utc_ms', category: DATE, description: 'ISO 8601 UTC com milissegundos.' },
  { name: 'iso_local_ms', category: DATE, description: 'ISO 8601 local com milissegundos.' },
  { name: 'iso_utc_m', category: DATE, description: 'ISO 8601 UTC com minutos.' },
  { name: 'iso_local_m', category: DATE, description: 'ISO 8601 local com minutos.' },
  { name: 'iso_utc_h', category: DATE, description: 'ISO 8601 UTC com horas.' },
  { name: 'iso_local_h', category: DATE, description: 'ISO 8601 local com horas.' },
  { name: 'iso_utc_nz', category: DATE, description: 'ISO 8601 UTC sem fuso.' },
  { name: 'iso_local_nz', category: DATE, description: 'ISO 8601 local sem fuso.' },
  { name: 'date_if_unknown', category: DATE, description: 'Converte para data se o valor ainda não for data.' },
  { name: 'time_if_unknown', category: DATE, description: 'Converte para hora se o valor ainda não for hora.' },
  { name: 'datetime_if_unknown', category: DATE, description: 'Converte para data/hora se necessário.' },

  // Booleanos e genéricos
  { name: 'then', category: BOOLEAN, description: 'Escolhe um valor conforme o booleano.', snippet: 'then(${1:"sim"}, ${2:"nao"})' },
  { name: 'has_content', category: TYPE, description: 'Verifica se o valor existe e não está vazio.' },
  { name: 'is_string', category: TYPE, description: 'Verifica se é string.' },
  { name: 'is_number', category: TYPE, description: 'Verifica se é número.' },
  { name: 'is_boolean', category: TYPE, description: 'Verifica se é booleano.' },
  { name: 'is_date', category: TYPE, description: 'Verifica se é data/hora.' },
  { name: 'is_hash', category: TYPE, description: 'Verifica se é hash.' },
  { name: 'is_sequence', category: TYPE, description: 'Verifica se é sequência.' },
  { name: 'is_collection', category: TYPE, description: 'Verifica se é coleção.' },
  { name: 'is_enumerable', category: TYPE, description: 'Verifica se é enumerável.' },
  { name: 'is_indexable', category: TYPE, description: 'Verifica se é indexável.' },
  { name: 'is_method', category: TYPE, description: 'Verifica se é método.' },
  { name: 'is_directive', category: TYPE, description: 'Verifica se é diretiva.' },
  { name: 'is_transform', category: TYPE, description: 'Verifica se é transformação.' },
  { name: 'is_markup_output', category: TYPE, description: 'Verifica se é saída markup.' },
  { name: 'is_node', category: XML, description: 'Verifica se é nó XML.' },
  { name: 'is_unknown_date_like', category: TYPE, description: 'Verifica se é data desconhecida.' },
  { name: 'api', category: MISC, description: 'Acessa a API Java do objeto.' },
  { name: 'has_api', category: MISC, description: 'Verifica se o objeto expõe API Java.' },
  { name: 'eval', category: MISC, description: 'Avalia uma string como expressão FTL.' },
  { name: 'interpret', category: MISC, description: 'Interpreta uma string como template.' },
  { name: 'new', category: MISC, description: 'Cria um objeto de uma classe Java.' },
  { name: 'namespace', category: MISC, description: 'Namespace ao qual o valor pertence.' },
  { name: 'absolute_template_name', category: MISC, description: 'Nome absoluto do template.' },
  { name: 'counter', category: MISC, description: 'Contador de ocorrências.' },
  { name: 'index', category: MISC, description: 'Índice atual em um loop.' },
  { name: 'has_next', category: MISC, description: 'Indica se há próxima iteração.' },
  { name: 'is_first', category: MISC, description: 'Indica se é a primeira iteração.' },
  { name: 'is_last', category: MISC, description: 'Indica se é a última iteração.' },
  { name: 'is_even_item', category: MISC, description: 'Indica se o item está em posição par.' },
  { name: 'is_odd_item', category: MISC, description: 'Indica se o item está em posição ímpar.' },

  // Nós XML
  { name: 'children', category: XML, description: 'Filhos do nó XML.' },
  { name: 'parent', category: XML, description: 'Nó pai.' },
  { name: 'root', category: XML, description: 'Nó raiz.' },
  { name: 'ancestors', category: XML, description: 'Ancestrais do nó.' },
  { name: 'node_name', category: XML, description: 'Nome do nó.' },
  { name: 'node_namespace', category: XML, description: 'Namespace do nó.' },
  { name: 'node_type', category: XML, description: 'Tipo do nó.' },
  { name: 'next_sibling', category: XML, description: 'Próximo irmão.' },
  { name: 'previous_sibling', category: XML, description: 'Irmão anterior.' }
];

const seenBuiltin = new Set<string>();
export const BUILTINS: BuiltinDoc[] = BUILTIN_CATALOG.filter(b => {
  if (seenBuiltin.has(b.name)) return false;
  seenBuiltin.add(b.name);
  return true;
});

export const BUILTIN_BY_NAME = new Map(BUILTINS.map(b => [b.name, b]));

export interface SpecialVariableDoc {
  name: string;
  description: string;
}

export const SPECIAL_VARIABLES: SpecialVariableDoc[] = [
  { name: '.data_model', description: 'Hash com o modelo de dados raiz.' },
  { name: '.globals', description: 'Variáveis globais.' },
  { name: '.vars', description: 'Variáveis do namespace atual.' },
  { name: '.lang', description: 'Idioma/locale atual.' },
  { name: '.locale', description: 'Locale atual.' },
  { name: '.now', description: 'Data e hora atuais.' },
  { name: '.main', description: 'Namespace do template principal.' },
  { name: '.namespace', description: 'Namespace atual.' },
  { name: '.output_encoding', description: 'Codificação da saída.' },
  { name: '.template_name', description: 'Nome do template atual.' },
  { name: '.current_template_name', description: 'Nome do template em processamento.' },
  { name: '.url_escaping_charset', description: 'Charset usado em escape de URL.' },
  { name: '.version', description: 'Versão do FreeMarker.' },
  { name: '.error', description: 'Erro atual dentro de recover.' },
  { name: '.pass', description: 'Variável de controle de passagens.' },
  { name: '.auto_esc', description: 'Indica se auto-escape está ativo.' },
  { name: '.incompatible_improvements', description: 'Nível de melhorias incompatíveis configurado.' },
  { name: '.node', description: 'Nó XML atual.' }
];
