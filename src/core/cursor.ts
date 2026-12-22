// The cursor for hover, goToDefinition and findReferences: on an identifier, as ADT's language server needs.
// A model often gives the column of a line start, a blank or the bracket after a name; ADT then answers nothing.

// ABAP's word characters, as adt-ls's VS Code language configuration (abap.json wordPattern) has them: anything but
// punctuation and white space. So - ~ > end a word: in ls_data-field, cl_x=>meth or intf~meth each part is a word.
// A namespace prefix /NS/ belongs to the name it starts (/ns/cl_foo); a lone / (WRITE / 1, a / b) is no word.
const WORD_CHARS = "[^`~!@#%^&*()\\-=+[{\\]}\\\\|;:'\",.<>/?\\s]";
const WORDS = new RegExp(`(?:/[A-Za-z0-9_]+/)?${WORD_CHARS}+`, 'gu');

// ADT answers nothing on keywords. ABAP reserves none, so a keyword is skipped only where it can't be a name:
// as the first word of a line (the statement keyword: CLASS, METHOD, DATA, …), or anywhere for the few words that
// are never names in practice (TYPE, REF TO, FROM, …). A cursor on value, key or line inside a statement stays.
const STATEMENTS = new Set(['class', 'interface', 'method', 'methods', 'class-methods', 'data', 'class-data', 'types', 'constants',
  'endmethod', 'endclass', 'endinterface', 'if', 'elseif', 'else', 'endif', 'loop', 'endloop', 'while', 'endwhile', 'do', 'enddo',
  'case', 'when', 'endcase', 'try', 'catch', 'cleanup', 'endtry', 'select', 'endselect', 'call', 'perform', 'form', 'endform',
  'function', 'endfunction', 'read', 'insert', 'modify', 'delete', 'append', 'clear', 'free', 'assign', 'raise', 'return', 'exit',
  'continue', 'check', 'authority', 'write', 'message', 'sort', 'collect', 'commit', 'rollback', 'submit', 'public', 'protected',
  'private', 'section', 'inheriting', 'definition', 'implementation', 'returning', 'importing', 'exporting', 'changing', 'raising',
  'exceptions', 'begin', 'end', 'aliases', 'interfaces', 'events', 'at', 'field', 'parameters', 'select', 'tables', 'report']);
const NEVER_NAMES = new Set(['type', 'ref', 'to', 'from', 'inheriting', 'definition', 'implementation', 'returning', 'importing',
  'exporting', 'changing', 'raising', 'endmethod', 'endclass', 'endif', 'endloop', 'endtry']);

export type Cursor = { character: number; word: string; moved: boolean };
type Word = { start: number; end: number; text: string; skip: boolean };

function words(text: string): Word[] {
  return [...text.matchAll(WORDS)].map((match, index) => {
    const lower = match[0].toLowerCase();
    return { start: match.index, end: match.index + match[0].length, text: match[0], skip: NEVER_NAMES.has(lower) || (index === 0 && STATEMENTS.has(lower)) };
  });
}

/**
 * The column (zero-based) to ask ADT at: the given one when it is on a name; else the nearest name on the line (the right
 * one on a tie, as a cursor before a name means that name). A query naming a word on the line wins: the occurrence
 * nearest the column. Keywords count only on a line of nothing else. Past the end of the line, or no word, is refused.
 */
export function snapCursor(text: string, column: number, query?: string): Cursor {
  if (column > text.length) throw new Error(`character ${column + 1} is past the end of the line (${text.length} characters); use a column on the name, e.g. from a Grep hit.`);
  const all = words(text);
  if (!all.length) throw new Error(`the line has no identifier to ask ADT about: "${text.trim().slice(0, 80)}"`);
  const distance = (word: Word) => column < word.start ? word.start - column : column >= word.end ? column - word.end + 1 : 0;
  const nearest = (candidates: Word[]) => candidates.reduce((best, word) => {
    const [a, b] = [distance(word), distance(best)];
    return a < b || (a === b && word.start > best.start && column < word.start) ? word : best;
  });
  const wanted = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const named = wanted ? all.filter(word => word.text.toLowerCase() === wanted) : [];
  const names = all.filter(word => !word.skip);
  const word = nearest(named.length ? named : names.length ? names : all);
  const character = column >= word.start && column < word.end ? column : column < word.start ? word.start : word.end - 1;
  return { character, word: word.text, moved: character !== column };
}
