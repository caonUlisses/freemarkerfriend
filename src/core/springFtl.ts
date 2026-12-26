import { MacroParam } from './parser';

export interface SpringFtlEntry {
  name: string;
  kind: 'macro' | 'function';
  params: MacroParam[];
  description: string;
}

/**
 * Catalog of `spring.ftl` (Spring Framework 5/6). The real file lives inside
 * spring-webmvc, not in the workspace, so the signatures are embedded here.
 */
export const SPRING_FTL_ENTRIES: SpringFtlEntry[] = [
  {
    name: 'message', kind: 'macro', params: [{ name: 'code' }],
    description: 'Resolves a MessageSource message and writes the text.'
  },
  {
    name: 'messageText', kind: 'macro', params: [{ name: 'code' }, { name: 'text' }],
    description: 'Resolves a message with a default text.'
  },
  {
    name: 'messageArgs', kind: 'macro', params: [{ name: 'code' }, { name: 'args' }],
    description: 'Resolves a message with arguments.'
  },
  {
    name: 'messageArgsText', kind: 'macro', params: [{ name: 'code' }, { name: 'args' }, { name: 'text' }],
    description: 'Resolves a message with arguments and default text.'
  },
  {
    name: 'url', kind: 'macro', params: [{ name: 'relativeUrl' }, { name: 'extra', variadic: true }],
    description: 'Writes a URL relative to the application context.'
  },
  {
    name: 'bind', kind: 'macro', params: [{ name: 'path' }],
    description: 'Binds a form field status (defines status/stringStatusValue).'
  },
  {
    name: 'bindEscaped', kind: 'macro', params: [{ name: 'path' }, { name: 'htmlEscape' }],
    description: 'Like bind, with explicit HTML escaping control.'
  },
  {
    name: 'formInput', kind: 'macro',
    params: [{ name: 'path' }, { name: 'attributes', defaultValue: '""' }, { name: 'fieldType', defaultValue: '"text"' }],
    description: 'Renders an input bound to a field.'
  },
  {
    name: 'formPasswordInput', kind: 'macro',
    params: [{ name: 'path' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renders a bound password input.'
  },
  {
    name: 'formHiddenInput', kind: 'macro',
    params: [{ name: 'path' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renders a bound hidden input.'
  },
  {
    name: 'formTextarea', kind: 'macro',
    params: [{ name: 'path' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renders a bound textarea.'
  },
  {
    name: 'formSingleSelect', kind: 'macro',
    params: [{ name: 'path' }, { name: 'options' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renders a single-select dropdown.'
  },
  {
    name: 'formMultiSelect', kind: 'macro',
    params: [{ name: 'path' }, { name: 'options' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renders a multi-select dropdown.'
  },
  {
    name: 'formRadioButtons', kind: 'macro',
    params: [{ name: 'path' }, { name: 'options' }, { name: 'separator', defaultValue: '""' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renders bound radio buttons.'
  },
  {
    name: 'formCheckboxes', kind: 'macro',
    params: [{ name: 'path' }, { name: 'options' }, { name: 'separator', defaultValue: '""' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renders bound checkboxes.'
  },
  {
    name: 'formCheckbox', kind: 'macro',
    params: [{ name: 'path' }, { name: 'attributes', defaultValue: '""' }],
    description: 'Renders a single bound checkbox.'
  },
  {
    name: 'showErrors', kind: 'macro',
    params: [{ name: 'separator' }, { name: 'classOrStyle', defaultValue: '""' }],
    description: 'Renders the errors of the bound field.'
  },
  {
    name: 'checkSelected', kind: 'macro', params: [{ name: 'value' }],
    description: 'Option selection helper.'
  },
  {
    name: 'contains', kind: 'function', params: [{ name: 'list' }, { name: 'item' }],
    description: 'Returns true if the sequence contains the item.'
  },
  {
    name: 'closeTag', kind: 'macro', params: [],
    description: 'Writes the closing `/>` used by the form macros.'
  }
];
