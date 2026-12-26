/**
 * FreeMarker directive, built-in and special variable catalogs.
 *
 * Descriptions are short and power completion documentation. The built-in
 * list covers the main operators from 2.3.x; unknown names remain valid
 * template text.
 */

export type SyntaxTagStyle = 'angle' | 'square';

export interface DirectiveDoc {
  name: string;
  /** Text inserted after `<#` or `[#`. May contain snippet placeholders. */
  body: string;
  /** Closing tag name; absent for bodyless directives. */
  close?: string;
  description: string;
  category: string;
}

const BLOCK = 'Blocks';
const FLOW = 'Control flow';
const VAR = 'Variables';
const REUSE = 'Reuse';
const OUTPUT = 'Output and escaping';
const MISC = 'Miscellaneous';

export const DIRECTIVES: DirectiveDoc[] = [
  { name: 'if', body: 'if ${1:condition}', close: 'if', category: FLOW, description: 'Executes the block when the condition is true.' },
  { name: 'elseif', body: 'elseif ${1:condition}', category: FLOW, description: 'Adds another condition to an if/elseif chain.' },
  { name: 'else', body: 'else', category: FLOW, description: 'Alternative branch of an if directive.' },
  { name: 'list', body: 'list ${1:sequence} as ${2:item}', close: 'list', category: FLOW, description: 'Iterates over a sequence or hash.' },
  { name: 'switch', body: 'switch ${1:value}', close: 'switch', category: FLOW, description: 'Selects a case block.' },
  { name: 'case', body: 'case ${1:value}', category: FLOW, description: 'A case inside a switch.' },
  { name: 'default', body: 'default', category: FLOW, description: 'Default case of a switch.' },
  { name: 'break', body: 'break', category: FLOW, description: 'Exits a loop or switch.' },
  { name: 'continue', body: 'continue', category: FLOW, description: 'Skips to the next loop iteration.' },

  { name: 'assign', body: 'assign ${1:name} = ${2:value}', category: VAR, description: 'Creates or updates a variable in the namespace.' },
  { name: 'global', body: 'global ${1:name} = ${2:value}', category: VAR, description: 'Creates or updates a global variable.' },
  { name: 'local', body: 'local ${1:name} = ${2:value}', category: VAR, description: 'Creates a local variable in the current scope.' },

  { name: 'macro', body: 'macro ${1:name}', close: 'macro', category: REUSE, description: 'Defines a reusable macro.' },
  { name: 'function', body: 'function ${1:name}(${2:arguments})', close: 'function', category: REUSE, description: 'Defines a function that returns a value.' },
  { name: 'nested', body: 'nested', category: REUSE, description: 'Renders the content nested inside the macro call.' },
  { name: 'return', body: 'return ${1:value}', category: REUSE, description: 'Returns a value from a function or ends a macro.' },
  { name: 'import', body: 'import "${1:path.ftl}" as ${2:alias}', category: REUSE, description: 'Imports macros/functions from another template into a namespace.' },
  { name: 'include', body: 'include "${1:path.ftl}"', category: REUSE, description: 'Includes another template at the current position.' },

  { name: 'compress', body: 'compress', close: 'compress', category: OUTPUT, description: 'Removes unnecessary whitespace from the output.' },
  { name: 'escape', body: 'escape ${1:"HTML"}', close: 'escape', category: OUTPUT, description: 'Applies escaping to the output of the block.' },
  { name: 'noescape', body: 'noescape', close: 'noescape', category: OUTPUT, description: 'Suspends escaping for the output of the block.' },
  { name: 'autoesc', body: 'autoesc', close: 'autoesc', category: OUTPUT, description: 'Enables auto-escaping inside the block.' },
  { name: 'noautoesc', body: 'noautoesc', close: 'noautoesc', category: OUTPUT, description: 'Disables auto-escaping inside the block.' },
  { name: 'outputformat', body: 'outputformat "${1:HTML}"', category: OUTPUT, description: 'Sets the output format for the block.' },
  { name: 'noparse', body: 'noparse', close: 'noparse', category: OUTPUT, description: 'Outputs the content without interpreting FTL.' },
  { name: 'flush', body: 'flush', category: OUTPUT, description: 'Forces the output buffer to be flushed.' },
  { name: 't', body: 't', category: OUTPUT, description: 'Transforms the block (legacy).' },
  { name: 'lt', body: 'lt', category: OUTPUT, description: 'Transforms the block (legacy).' },
  { name: 'rt', body: 'rt', category: OUTPUT, description: 'Transforms the block (legacy).' },
  { name: 'nt', body: 'nt', category: OUTPUT, description: 'Transforms the block (legacy).' },

  { name: 'attempt', body: 'attempt', close: 'attempt', category: MISC, description: 'Executes the block while catching runtime errors.' },
  { name: 'recover', body: 'recover', category: MISC, description: 'Handles the error of an attempt block.' },
  { name: 'fallback', body: 'fallback', category: MISC, description: 'Alternative block for an attempt.' },
  { name: 'setting', body: 'setting ${1:name} = ${2:value}', category: MISC, description: 'Changes a parser setting for this template.' },
  { name: 'ftl', body: 'ftl', category: MISC, description: 'Header with template information.' },
  { name: 'stop', body: 'stop', category: MISC, description: 'Stops processing with an error.' },
  { name: 'visit', body: 'visit ${1:node}', category: MISC, description: 'Visits an XML node (legacy).' },
  { name: 'recurse', body: 'recurse ${1:node}', category: MISC, description: 'Recursively processes an XML node (legacy).' }
];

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
  return style === 'angle' ? '<#directive ...>' : '[#directive ...]';
}

export interface BuiltinDoc {
  name: string;
  description: string;
  category: string;
  /** Optional snippet text; by default only the name is inserted. */
  snippet?: string;
}

const STRING = 'String';
const SEQUENCE = 'Sequence';
const HASH = 'Hash';
const NUMBER = 'Number';
const DATE = 'Date/time';
const BOOLEAN = 'Boolean';
const TYPE = 'Type and content';
const XML = 'XML and output';

export const BUILTIN_CATALOG: BuiltinDoc[] = [
  // Strings
  { name: 'boolean', category: STRING, description: 'Converts to boolean.' },
  { name: 'cap_first', category: STRING, description: 'Capitalizes the first letter.' },
  { name: 'capitalize', category: STRING, description: 'Capitalizes the first letter of each word.' },
  { name: 'chop_linebreak', category: STRING, description: 'Removes the trailing line break.' },
  { name: 'contains', category: STRING, description: 'Checks whether the string contains another string.', snippet: 'contains(${1:"text"})' },
  { name: 'date', category: DATE, description: 'Parses the string as a date.' },
  { name: 'datetime', category: DATE, description: 'Parses the string as a date and time.' },
  { name: 'ends_with', category: STRING, description: 'Checks whether the string ends with the suffix.', snippet: 'ends_with(${1:"suffix"})' },
  { name: 'ensure_ends_with', category: STRING, description: 'Ensures the string ends with the suffix.', snippet: 'ensure_ends_with(${1:"suffix"})' },
  { name: 'ensure_starts_with', category: STRING, description: 'Ensures the string starts with the prefix.', snippet: 'ensure_starts_with(${1:"prefix"})' },
  { name: 'esc', category: XML, description: 'Escapes according to the output format.' },
  { name: 'groups', category: SEQUENCE, description: 'Match result: groups found.' },
  { name: 'html', category: XML, description: 'Applies HTML escaping.' },
  { name: 'index_of', category: STRING, description: 'Position of the first occurrence.', snippet: 'index_of(${1:"text"})' },
  { name: 'j_string', category: STRING, description: 'Escapes as a Java string literal.' },
  { name: 'js_string', category: STRING, description: 'Escapes as a JavaScript string literal.' },
  { name: 'json_string', category: STRING, description: 'Escapes as a JSON string literal.' },
  { name: 'keep_after', category: STRING, description: 'Keeps the text after the delimiter.', snippet: 'keep_after(${1:"text"})' },
  { name: 'keep_after_last', category: STRING, description: 'Keeps the text after the last occurrence.', snippet: 'keep_after_last(${1:"text"})' },
  { name: 'keep_before', category: STRING, description: 'Keeps the text before the delimiter.', snippet: 'keep_before(${1:"text"})' },
  { name: 'keep_before_last', category: STRING, description: 'Keeps the text before the last occurrence.', snippet: 'keep_before_last(${1:"text"})' },
  { name: 'last_index_of', category: STRING, description: 'Position of the last occurrence.', snippet: 'last_index_of(${1:"text"})' },
  { name: 'left_pad', category: STRING, description: 'Right-aligns the string by padding with spaces.', snippet: 'left_pad(${1:10})' },
  { name: 'length', category: STRING, description: 'String length.' },
  { name: 'lower_case', category: STRING, description: 'Converts to lowercase.' },
  { name: 'matches', category: STRING, description: 'Tests the string against a regular expression.', snippet: 'matches(${1:"regex"})' },
  { name: 'no_esc', category: XML, description: 'Does not apply escaping.' },
  { name: 'number', category: STRING, description: 'Converts the string to a number.' },
  { name: 'replace', category: STRING, description: 'Replaces occurrences.', snippet: 'replace(${1:"old"}, ${2:"new"})' },
  { name: 'right_pad', category: STRING, description: 'Left-aligns the string by padding with spaces.', snippet: 'right_pad(${1:10})' },
  { name: 'remove_beginning', category: STRING, description: 'Removes the prefix if present.', snippet: 'remove_beginning(${1:"prefix"})' },
  { name: 'remove_ending', category: STRING, description: 'Removes the suffix if present.', snippet: 'remove_ending(${1:"suffix"})' },
  { name: 'rtf', category: XML, description: 'Applies RTF escaping.' },
  { name: 'split', category: SEQUENCE, description: 'Splits the string into a sequence.', snippet: 'split(${1:" "})' },
  { name: 'starts_with', category: STRING, description: 'Checks whether the string starts with the prefix.', snippet: 'starts_with(${1:"prefix"})' },
  { name: 'string', category: STRING, description: 'Converts the value to a string.' },
  { name: 'substring', category: STRING, description: 'Extracts part of the string.', snippet: 'substring(${1:0})' },
  { name: 'trim', category: STRING, description: 'Removes leading and trailing whitespace.' },
  { name: 'trim_to_null', category: STRING, description: 'Like trim, but an empty string becomes null.' },
  { name: 'blank_to_null', category: STRING, description: 'A blank string becomes null.' },
  { name: 'uncap_first', category: STRING, description: 'Lowercases the first letter.' },
  { name: 'upper_case', category: STRING, description: 'Converts to uppercase.' },
  { name: 'url', category: STRING, description: 'URL-encodes the string.' },
  { name: 'url_path', category: STRING, description: 'Encodes the string as a URL path.' },
  { name: 'word_list', category: SEQUENCE, description: 'Lists the words in the string.' },
  { name: 'xhtml', category: XML, description: 'Applies XHTML escaping.' },
  { name: 'xml', category: XML, description: 'Applies XML escaping.' },
  { name: 'truncate', category: STRING, description: 'Limits the string length.', snippet: 'truncate(${1:50})' },
  { name: 'indent', category: STRING, description: 'Indents the lines of the string.', snippet: 'indent(${1:4})' },
  { name: 'html_escape', category: XML, description: 'Alias of ?html in older versions.' },

  // Sequences
  { name: 'chunk', category: SEQUENCE, description: 'Splits the sequence into groups.', snippet: 'chunk(${1:3})' },
  { name: 'drop_while', category: SEQUENCE, description: 'Drops items while the predicate is true.', snippet: 'drop_while(${1:item -> ...})' },
  { name: 'filter', category: SEQUENCE, description: 'Filters the sequence with a lambda.', snippet: 'filter(${1:item -> ...})' },
  { name: 'first', category: SEQUENCE, description: 'First item of the sequence.' },
  { name: 'groups', category: SEQUENCE, description: 'Groups items by a key.', snippet: 'groups(${1:item -> ...})' },
  { name: 'join', category: SEQUENCE, description: 'Joins the items into a string.', snippet: 'join(${1:", "})' },
  { name: 'last', category: SEQUENCE, description: 'Last item of the sequence.' },
  { name: 'map', category: SEQUENCE, description: 'Transforms each item with a lambda.', snippet: 'map(${1:item -> ...})' },
  { name: 'min', category: SEQUENCE, description: 'Smallest item in the sequence.' },
  { name: 'max', category: SEQUENCE, description: 'Largest item in the sequence.' },
  { name: 'reverse', category: SEQUENCE, description: 'Reverses the sequence.' },
  { name: 'seq_contains', category: SEQUENCE, description: 'Checks whether the sequence contains the value.', snippet: 'seq_contains(${1:value})' },
  { name: 'seq_index_of', category: SEQUENCE, description: 'Index of the first occurrence.', snippet: 'seq_index_of(${1:value})' },
  { name: 'seq_last_index_of', category: SEQUENCE, description: 'Index of the last occurrence.', snippet: 'seq_last_index_of(${1:value})' },
  { name: 'size', category: SEQUENCE, description: 'Number of items.' },
  { name: 'sort', category: SEQUENCE, description: 'Sorts the sequence.' },
  { name: 'sort_by', category: SEQUENCE, description: 'Sorts by a key.', snippet: 'sort_by(${1:item -> ...})' },
  { name: 'take_while', category: SEQUENCE, description: 'Keeps items while the predicate is true.', snippet: 'take_while(${1:item -> ...})' },
  { name: 'sequence', category: SEQUENCE, description: 'Converts to a sequence.' },
  { name: 'item_cycle', category: SEQUENCE, description: 'Cycles through items based on the loop index.' },
  { name: 'item_parity', category: SEQUENCE, description: 'Returns "odd" or "even" based on the loop index.' },
  { name: 'item_parity_cap', category: SEQUENCE, description: 'Like item_parity, capitalized.' },

  // Hash
  { name: 'keys', category: HASH, description: 'Hash keys.' },
  { name: 'values', category: HASH, description: 'Hash values.' },
  { name: 'map', category: HASH, description: 'Transforms the hash values with a lambda.' },
  { name: 'filter', category: HASH, description: 'Filters the hash entries with a lambda.' },

  // Numbers
  { name: 'abs', category: NUMBER, description: 'Absolute value.' },
  { name: 'c', category: NUMBER, description: 'Formats as a computer number (no separators).' },
  { name: 'ceiling', category: NUMBER, description: 'Rounds up.' },
  { name: 'floor', category: NUMBER, description: 'Rounds down.' },
  { name: 'int', category: NUMBER, description: 'Integer part of the number.' },
  { name: 'round', category: NUMBER, description: 'Rounds to the nearest integer.' },
  { name: 'is_infinite', category: NUMBER, description: 'Checks whether the number is infinite.' },
  { name: 'is_nan', category: NUMBER, description: 'Checks whether the value is not a number.' },
  { name: 'lower_abc', category: NUMBER, description: 'Converts 1, 2, 3... to a, b, c...' },
  { name: 'upper_abc', category: NUMBER, description: 'Converts 1, 2, 3... to A, B, C...' },

  // Dates
  { name: 'iso_utc', category: DATE, description: 'Formats as ISO 8601 UTC.' },
  { name: 'iso_local', category: DATE, description: 'Formats as ISO 8601 local time.' },
  { name: 'iso_utc_ms', category: DATE, description: 'ISO 8601 UTC with milliseconds.' },
  { name: 'iso_local_ms', category: DATE, description: 'ISO 8601 local time with milliseconds.' },
  { name: 'iso_utc_m', category: DATE, description: 'ISO 8601 UTC with minutes.' },
  { name: 'iso_local_m', category: DATE, description: 'ISO 8601 local time with minutes.' },
  { name: 'iso_utc_h', category: DATE, description: 'ISO 8601 UTC with hours.' },
  { name: 'iso_local_h', category: DATE, description: 'ISO 8601 local time with hours.' },
  { name: 'iso_utc_nz', category: DATE, description: 'ISO 8601 UTC without time zone.' },
  { name: 'iso_local_nz', category: DATE, description: 'ISO 8601 local time without time zone.' },
  { name: 'date_if_unknown', category: DATE, description: 'Converts to a date if the value is not a date yet.' },
  { name: 'time_if_unknown', category: DATE, description: 'Converts to a time if the value is not a time yet.' },
  { name: 'datetime_if_unknown', category: DATE, description: 'Converts to a date/time if needed.' },

  // Booleans and generic
  { name: 'then', category: BOOLEAN, description: 'Chooses a value based on the boolean.', snippet: 'then(${1:"yes"}, ${2:"no"})' },
  { name: 'has_content', category: TYPE, description: 'Checks whether the value exists and is not empty.' },
  { name: 'is_string', category: TYPE, description: 'Checks whether the value is a string.' },
  { name: 'is_number', category: TYPE, description: 'Checks whether the value is a number.' },
  { name: 'is_boolean', category: TYPE, description: 'Checks whether the value is a boolean.' },
  { name: 'is_date', category: TYPE, description: 'Checks whether the value is a date/time.' },
  { name: 'is_hash', category: TYPE, description: 'Checks whether the value is a hash.' },
  { name: 'is_sequence', category: TYPE, description: 'Checks whether the value is a sequence.' },
  { name: 'is_collection', category: TYPE, description: 'Checks whether the value is a collection.' },
  { name: 'is_enumerable', category: TYPE, description: 'Checks whether the value is enumerable.' },
  { name: 'is_indexable', category: TYPE, description: 'Checks whether the value is indexable.' },
  { name: 'is_method', category: TYPE, description: 'Checks whether the value is a method.' },
  { name: 'is_directive', category: TYPE, description: 'Checks whether the value is a directive.' },
  { name: 'is_transform', category: TYPE, description: 'Checks whether the value is a transform.' },
  { name: 'is_markup_output', category: TYPE, description: 'Checks whether the value is markup output.' },
  { name: 'is_node', category: XML, description: 'Checks whether the value is an XML node.' },
  { name: 'is_unknown_date_like', category: TYPE, description: 'Checks whether the value is an unknown date-like value.' },
  { name: 'api', category: MISC, description: 'Accesses the Java API of the object.' },
  { name: 'has_api', category: MISC, description: 'Checks whether the object exposes a Java API.' },
  { name: 'eval', category: MISC, description: 'Evaluates a string as an FTL expression.' },
  { name: 'interpret', category: MISC, description: 'Interprets a string as a template.' },
  { name: 'new', category: MISC, description: 'Creates an object of a Java class.' },
  { name: 'namespace', category: MISC, description: 'Namespace to which the value belongs.' },
  { name: 'absolute_template_name', category: MISC, description: 'Absolute template name.' },
  { name: 'counter', category: MISC, description: 'Occurrence counter.' },
  { name: 'index', category: MISC, description: 'Current index in a loop.' },
  { name: 'has_next', category: MISC, description: 'Whether there is a next iteration.' },
  { name: 'is_first', category: MISC, description: 'Whether this is the first iteration.' },
  { name: 'is_last', category: MISC, description: 'Whether this is the last iteration.' },
  { name: 'is_even_item', category: MISC, description: 'Whether the item is at an even position.' },
  { name: 'is_odd_item', category: MISC, description: 'Whether the item is at an odd position.' },

  // XML nodes
  { name: 'children', category: XML, description: 'Children of the XML node.' },
  { name: 'parent', category: XML, description: 'Parent node.' },
  { name: 'root', category: XML, description: 'Root node.' },
  { name: 'ancestors', category: XML, description: 'Ancestors of the node.' },
  { name: 'node_name', category: XML, description: 'Node name.' },
  { name: 'node_namespace', category: XML, description: 'Node namespace.' },
  { name: 'node_type', category: XML, description: 'Node type.' },
  { name: 'next_sibling', category: XML, description: 'Next sibling.' },
  { name: 'previous_sibling', category: XML, description: 'Previous sibling.' }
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
  { name: '.data_model', description: 'Hash with the root data model.' },
  { name: '.globals', description: 'Global variables.' },
  { name: '.vars', description: 'Variables in the current namespace.' },
  { name: '.lang', description: 'Current language/locale.' },
  { name: '.locale', description: 'Current locale.' },
  { name: '.now', description: 'Current date and time.' },
  { name: '.main', description: 'Namespace of the main template.' },
  { name: '.namespace', description: 'Current namespace.' },
  { name: '.output_encoding', description: 'Output encoding.' },
  { name: '.template_name', description: 'Name of the current template.' },
  { name: '.current_template_name', description: 'Name of the template being processed.' },
  { name: '.url_escaping_charset', description: 'Charset used for URL escaping.' },
  { name: '.version', description: 'FreeMarker version.' },
  { name: '.error', description: 'Current error inside recover.' },
  { name: '.pass', description: 'Pass control variable.' },
  { name: '.auto_esc', description: 'Whether auto-escaping is active.' },
  { name: '.incompatible_improvements', description: 'Configured incompatible improvements level.' },
  { name: '.node', description: 'Current XML node.' }
];
