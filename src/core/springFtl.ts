import { MacroParam } from './parser';

export interface SpringFtlEntry {
  name: string;
  kind: 'macro' | 'function';
  params: MacroParam[];
  description: string;
}

/**
 * Catálogo de `spring.ftl` (Spring Framework 5/6). O arquivo real fica dentro
 * de spring-webmvc, não no workspace; por isso as assinaturas são embutidas.
 */
export const SPRING_FTL_ENTRIES: SpringFtlEntry[] = [
  {
    name: 'message', kind: 'macro', params: [{ name: 'code' }],
    description: 'Resolve uma mensagem do MessageSource e escreve o texto.'
  },
  {
    name: 'messageText', kind: 'macro', params: [{ name: 'code' }, { name: 'text' }],
    description: 'Resolve uma mensagem com texto padrão.'
  },
  {
    name: 'messageArgs', kind: 'macro', params: [{ name: 'code' }, { name: 'args' }],
    description: 'Resolve uma mensagem com argumentos.'
  },
  {
    name: 'messageArgsText', kind: 'macro', params: [{ name: 'code' }, { name: 'args' }, { name: 'text' }],
    description: 'Resolve uma mensagem com argumentos e texto padrão.'
  },
  {
    name: 'url', kind: 'macro', params: [{ name: 'relativeUrl' }, { name: 'extra', variadic: true }],
    description: 'Escreve uma URL relativa ao contexto da aplicação.'
  },
  {
    name: 'bind', kind: 'macro', params: [{ name: 'path' }],
    description: 'Vincula o status de um campo do formulário (define status/stringStatusValue).'
  },
  {
    name: 'bindEscaped', kind: 'macro', params: [{ name: 'path' }, { name: 'htmlEscape' }],
    description: 'Como bind, com controle explícito de escape HTML.'
  },
  {
    name: 'formInput', kind: 'macro',
    params: [{ name: 'path' }, { name: 'attributes', defaultValue: '""' }, { name: 'fieldType', defaultValue: '"text"' }],
    description: 'Renderiza um input vinculado a um campo.'
  },
  {
    name: 'formPasswordInput', kind: 'macro',
    params: [{ name: 'path' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renderiza um input de senha vinculado.'
  },
  {
    name: 'formHiddenInput', kind: 'macro',
    params: [{ name: 'path' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renderiza um input hidden vinculado.'
  },
  {
    name: 'formTextarea', kind: 'macro',
    params: [{ name: 'path' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renderiza um textarea vinculado.'
  },
  {
    name: 'formSingleSelect', kind: 'macro',
    params: [{ name: 'path' }, { name: 'options' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renderiza um select de escolha única.'
  },
  {
    name: 'formMultiSelect', kind: 'macro',
    params: [{ name: 'path' }, { name: 'options' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renderiza um select de múltipla escolha.'
  },
  {
    name: 'formRadioButtons', kind: 'macro',
    params: [{ name: 'path' }, { name: 'options' }, { name: 'separator', defaultValue: '""' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renderiza radio buttons vinculados.'
  },
  {
    name: 'formCheckboxes', kind: 'macro',
    params: [{ name: 'path' }, { name: 'options' }, { name: 'separator', defaultValue: '""' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renderiza checkboxes vinculados.'
  },
  {
    name: 'formCheckbox', kind: 'macro',
    params: [{ name: 'path' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renderiza um único checkbox vinculado.'
  },
  {
    name: 'showErrors', kind: 'macro',
    params: [{ name: 'separator' }, { name: 'classOrStyle', defaultValue: '""' }],
    description: 'Renderiza os erros do campo vinculado.'
  },
  {
    name: 'checkSelected', kind: 'macro', params: [{ name: 'value' }],
    description: 'Auxiliar de seleção de opções.'
  },
  {
    name: 'contains', kind: 'function', params: [{ name: 'list' }, { name: 'item' }],
    description: 'Retorna true se a sequência contém o item.'
  },
  {
    name: 'closeTag', kind: 'macro', params: [],
    description: 'Escreve o fechamento `/>` usado pelas macros de formulário.'
  }
];
