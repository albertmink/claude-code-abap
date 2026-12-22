import test from 'node:test';
import assert from 'node:assert/strict';
import { isRepositoryPath, parseSourceSearch, repositoryGrepOptions, locationResult, hitFiles, hitObject, repositorySourceResult, requiredLiteral, grepScope, searchProperties as filterString, inIncludes } from '../src/core/repo-grep.ts';

const BASE = 'abap:/repotree-v1/A4H_000_X_EN/System%20Library/BASIS/SEOK/Source%20Code%20Library/Function%20Groups/SEOK/';

test('abap: and abap:* are repository paths; object names and URIs are not', () => {
  for (const path of ['abap:', 'abap:*', '/Users/x/project/abap:', ' abap:* ']) assert.equal(isRepositoryPath(path), true, path);
  for (const path of ['abap:SEOK', 'abap:ZCL_*', 'abap:/repotree-v1/X/a.clas.abap', '/tmp/x', undefined]) assert.equal(isRepositoryPath(path), false, String(path));
});

test('requiredLiteral takes the longest literal text every match contains', () => {
  // Split on non-identifier chars; prefer non-keyword >= 3 chars, else longest token
  assert.equal(requiredLiteral('AUTHORITY-CHECK'), 'AUTHORITY'); // Split: AUTHORITY, CHECK -> both keywords -> pick longer AUTHORITY
  assert.equal(requiredLiteral('method\\s+SAVE_CLASS_SOURCE'), 'SAVE_CLASS_SOURCE'); // Split: method, SAVE_CLASS_SOURCE -> pick non-keyword >= 3 chars
  assert.equal(requiredLiteral("CALL FUNCTION 'SEO"), 'SEO'); // Split: CALL, FUNCTION, SEO -> SEO is 3 chars non-keyword
  assert.ok(['a', 'b'].includes(requiredLiteral('a\\.b')!)); // Split: a, b -> both non-keyword < 3 chars -> pick either by length, then name
  assert.equal(requiredLiteral('colou?r_value'), 'r_value'); // 'colo' becomes optional, 'r_value' is the required part
  assert.equal(requiredLiteral('abc+'), 'abc'); // 'abc' required
  assert.equal(requiredLiteral('x(foo|bar)yy'), 'yy'); // Group is skipped, only 'yy' is required
  assert.equal(requiredLiteral('[a-z]+\\d*'), undefined); // Character class has no literal
  assert.equal(requiredLiteral('^\\s*insert report'), 'report'); // Split: insert, report -> report is non-keyword >= 3 chars
});

// M1.1: requiredLiteral splits on non-alphanumeric and picks the most selective token
test('requiredLiteral splits on non-identifier characters and uses longest non-keyword token', () => {
  // Split on space: "class lcl_" -> ["class", "lcl_"] -> pick "lcl_" (longer, not keyword)
  assert.equal(requiredLiteral('class lcl_'), 'lcl_');
  // CLASS and spaces: "CLASS\\s+lcl_" -> pick "lcl_" (longest non-keyword)
  assert.equal(requiredLiteral('CLASS\\s+lcl_'), 'lcl_');
  // Arrow operator: "a=>b_c" -> ["a", "b_c"] -> pick "b_c" (longer)
  assert.equal(requiredLiteral('a=>b_c'), 'b_c');
  // Method call with parens: "x->meth( )" -> pick "meth"
  assert.equal(requiredLiteral('x->meth\\( \\)'), 'meth');
  // Namespaced name stays as one token: "/BOBF/IF_FRW" -> one token "/BOBF/IF_FRW"
  assert.equal(requiredLiteral('/BOBF/IF_FRW'), '/BOBF/IF_FRW');
});

test('requiredLiteral prefers non-keyword >= 3 chars with new patterns', () => {
  // Split on hyphen: "ls_data-field" -> ["ls_data", "field"] -> both non-keyword, pick 7-char ls_data
  assert.equal(requiredLiteral('ls_data-field'), 'ls_data');
  // "class x" -> ["class", "x"]: x is too short to be selective, so the longest token wins
  assert.equal(requiredLiteral('class x'), 'class');
  // Both are keywords: "AUTHORITY-CHECK" -> ["AUTHORITY", "CHECK"] -> pick longer AUTHORITY
  assert.equal(requiredLiteral('AUTHORITY-CHECK'), 'AUTHORITY');
});

test('options split | alternatives into search terms and default to files_with_matches', () => {
  const options = repositoryGrepOptions({ pattern: 'INSERT_REPORT|DELETE_REPORT|insert_report', glob: 'seok' });
  assert.deepEqual(options.terms, ['INSERT_REPORT', 'DELETE_REPORT']);
  assert.equal(options.filter, '#package:SEOK');
  assert.equal(options.mode, 'files_with_matches');
  assert.equal(options.ignoreCase, true);
  assert.equal(repositoryGrepOptions({ pattern: 'x1', '-i': false }).ignoreCase, false);
  assert.equal(repositoryGrepOptions({ pattern: 'x1', glob: '{SEOK,seop}', type: 'CLAS,abap' }).filter, '#package:SEOK,SEOP #type:clas');
  assert.equal(repositoryGrepOptions({ pattern: 'x1', type: 'abap' }).filter, '');
});

test('options refuse what ADT text search cannot do', () => {
  assert.throws(() => repositoryGrepOptions({ pattern: 'AUTH|\\w+' }), /needs literal text/);
  assert.throws(() => repositoryGrepOptions({ pattern: 'x1', glob: 'a.b.c.d' }), /no shape Grep knows; glob parts are package names/);
  assert.throws(() => repositoryGrepOptions({ pattern: 'x1', glob: '*.intf.testclasses.abap' }), /no shape/);
  assert.throws(() => repositoryGrepOptions({ pattern: 'x1', glob: 'SE-OK' }), /not a package name/);
  assert.throws(() => repositoryGrepOptions({ pattern: 'x1', glob: 'zcl_*.clas, *.intf' }), /take one object type/);
  assert.throws(() => repositoryGrepOptions({ pattern: 'x1', output_mode: 'nope' }), /output_mode/);
  assert.throws(() => repositoryGrepOptions({ pattern: '(' }), /Invalid Grep pattern/);
});

test('parseSourceSearch reads locations as 1-based lines and maps their URIs', () => {
  const uri = `${BASE}seoq.fugr.lseoqf00.reps.abap`;
  const range = (line: number) => ({ start: { line, character: 4 }, end: { line, character: 19 } });
  assert.deepEqual(parseSourceSearch({ locations: [{ uri, range: range(202) }, { uri, range: range(209) }, { uri: 7 }], hasMore: false }, raw => raw.toLowerCase()), {
    hits: [{ uri: uri.toLowerCase(), line: 203 }, { uri: uri.toLowerCase(), line: 210 }], hasMore: false,
  });
  assert.deepEqual(parseSourceSearch({ locations: [], messages: [{ message: 'No results found.', severity: 1 }], hasMore: false }), { hits: [], hasMore: false });
  assert.throws(() => parseSourceSearch({ messages: [] }), /no locations/);
});

test('hit files are deduplicated per line, kept to the includes, and named by their object', () => {
  const hits = [{ uri: 'abap:/x/cl_a.clas.abap', line: 9 }, { uri: 'abap:/x/cl_a.clas.abap', line: 3 }, { uri: 'abap:/x/cl_a.clas.abap', line: 9 },
    { uri: 'abap:/x/cl_a.clas.testclasses.abap', line: 1 }];
  assert.deepEqual([...hitFiles(hits, grepScope({}))], [['abap:/x/cl_a.clas.abap', [3, 9]], ['abap:/x/cl_a.clas.testclasses.abap', [1]]]);
  assert.deepEqual([...hitFiles(hits, grepScope({ glob: '*.testclasses.abap' })).keys()], ['abap:/x/cl_a.clas.testclasses.abap']);
  assert.deepEqual(['abap:/x/cl_a.clas.testclasses.abap', 'abap:/x/seok.fugr.seo_x.func.abap', 'abap:/x/%28sap%29cl_b.clas.abap'].map(hitObject), ['cl_a', 'seok', '(sap)cl_b']);
});

test('plain identifiers are answered from the locations; anything else is matched in the source', () => {
  assert.equal(repositoryGrepOptions({ pattern: 'SAVE_CLASS_SOURCE|lock_class' }).literal, true);
  for (const input of [{ pattern: 'save_class_source\\b' }, { pattern: 'call method x1' }, { pattern: 'x1', '-i': false }, { pattern: 'x1', multiline: true }]) {
    assert.equal(repositoryGrepOptions(input).literal, false, JSON.stringify(input));
  }
  const files = new Map([['abap:/a.clas.abap', [3, 9]], ['abap:/b.prog.abap', [1]]]);
  assert.deepEqual(locationResult(files, repositoryGrepOptions({ pattern: 'x1' })).result, { mode: 'files_with_matches', filenames: ['abap:/a.clas.abap', 'abap:/b.prog.abap'], numFiles: 2, totalFiles: 2 });
  assert.deepEqual(locationResult(files, repositoryGrepOptions({ pattern: 'x1', output_mode: 'count' })).result, { mode: 'count', numFiles: 2, filenames: [], content: 'abap:/a.clas.abap:2\nabap:/b.prog.abap:1', numMatches: 3 });
  const paged = locationResult(files, repositoryGrepOptions({ pattern: 'x1', head_limit: 1, offset: 1 }));
  assert.deepEqual(paged.result, { mode: 'files_with_matches', filenames: ['abap:/b.prog.abap'], numFiles: 1, totalFiles: 2, appliedOffset: 1 });
});

test('glob parts are read by shape: packages, types, includes and name patterns', () => {
  const plain = grepScope({ glob: 'SAFF_CORE, $TMP' });
  assert.deepEqual([plain.packages, plain.types, plain.includes, plain.objects], [['SAFF_CORE', '$TMP'], [], [], []]);
  assert.equal(filterString(grepScope({ glob: '*.clas.abap' })), '#type:clas');
  assert.equal(filterString(grepScope({ glob: '**/*.intf' })), '#type:intf');
  assert.equal(filterString(grepScope({ glob: '*.abap' })), '');
  const tests = grepScope({ glob: 'SAFF_CORE, *.testclasses.abap' });
  assert.equal(filterString(tests), '#package:SAFF_CORE #type:clas');
  assert.deepEqual(tests.includes, ['testclasses']);
  assert.equal(inIncludes(tests, 'abap:/x/cl_a.clas.testclasses.abap'), true);
  assert.equal(inIncludes(tests, 'abap:/x/cl_a.clas.abap'), false);
  assert.equal(inIncludes(grepScope({}), 'abap:/x/cl_a.clas.abap'), true);
  const names = grepScope({ glob: 'cl_aff_l*' });
  assert.deepEqual(names.objects.map(object => [object.pattern, object.type]), [['CL_AFF_L*', undefined]]);
  assert.equal(filterString(names), '');
  assert.equal(filterString(names, ['CL_AFF_LOG', 'CL_AFF_LANGUAGE_CONVERTER']), '#object:CL_AFF_LOG,CL_AFF_LANGUAGE_CONVERTER');
  const typed = grepScope({ glob: 'SAFF_CORE zcl_fo?.clas' });
  assert.deepEqual(typed.objects.map(object => [object.pattern, object.type, object.name.test('ZCL_FOO'), object.name.test('ZCL_FOOO')]), [['ZCL_FO*', 'clas', true, false]]);
  assert.equal(filterString(typed, ['ZCL_FOO']), '#package:SAFF_CORE #object:ZCL_FOO');
  // A single type or include part applies to the name patterns.
  const mixed = grepScope({ glob: 'cl_aff_l*, *.testclasses.abap' });
  assert.deepEqual([mixed.objects[0]!.type, mixed.includes], ['clas', ['testclasses']]);
  assert.equal(grepScope({ glob: 'cl_a*', type: 'clas' }).objects[0]!.type, 'clas');
});

test('the source Grep takes context lines in content mode only', () => {
  assert.deepEqual([repositoryGrepOptions({ pattern: 'x1', '-C': 2 }).sourceGrep.before, repositoryGrepOptions({ pattern: 'x1', '-C': 2 }).sourceGrep.after], [0, 0]);
  const context = repositoryGrepOptions({ pattern: 'x1', '-C': 2, output_mode: 'content' }).sourceGrep;
  assert.deepEqual([context.before, context.after, context.contextBreaks, context.headLimit, context.offset], [2, 2, true, 0, 0]);
  assert.equal(repositoryGrepOptions({ pattern: 'a1.*b1', multiline: true }).sourceGrep.multiline, true);
});

test('source result renders ripgrep multi-file context lines and the shown lines per file', () => {
  const files = [
    { uri: 'abap:/a.clas.abap', content: 'one\ntwo lcl_x\nthree\nfour\nfive\nsix lcl_y\n' },
    { uri: 'abap:/b.clas.abap', content: 'lcl_z\nnext\n' },
    { uri: 'abap:/c.clas.abap', content: 'no hit here\n' },
  ];
  const options = repositoryGrepOptions({ pattern: 'lcl_', '-C': 1, output_mode: 'content' });
  const found = repositorySourceResult(files, options);
  assert.equal(found.result.content, [
    'abap:/a.clas.abap-1-one', 'abap:/a.clas.abap:2:two lcl_x', 'abap:/a.clas.abap-3-three', '--',
    'abap:/a.clas.abap-5-five', 'abap:/a.clas.abap:6:six lcl_y', '--',
    'abap:/b.clas.abap:1:lcl_z', 'abap:/b.clas.abap-2-next',
  ].join('\n'));
  assert.deepEqual([found.files, found.matchingLines, found.result.numFiles], [2, 3, 2]);
  assert.deepEqual([...found.blocks], [['abap:/a.clas.abap', [[1, 3], [5, 6]]], ['abap:/b.clas.abap', [[1, 2]]]]);
  // Paging keeps evidence to the delivered lines only.
  const paged = repositorySourceResult(files, { ...options, headLimit: 2 });
  assert.equal(paged.result.content, 'abap:/a.clas.abap-1-one\nabap:/a.clas.abap:2:two lcl_x');
  assert.deepEqual([...paged.blocks], [['abap:/a.clas.abap', [[1, 2]]]]);
});

test('multiline source result matches across lines and counts per file', () => {
  const files = [{ uri: 'abap:/a.clas.abap', content: 'method a1.\n  x = 1.\nendmethod.\n' }, { uri: 'abap:/b.clas.abap', content: 'a1 only\n' }];
  const options = repositoryGrepOptions({ pattern: 'a1\\.\\n\\s+x', multiline: true, output_mode: 'count' });
  assert.deepEqual(repositorySourceResult(files, options).result, { mode: 'count', numFiles: 1, filenames: [], content: 'abap:/a.clas.abap:2', numMatches: 2 });
});
