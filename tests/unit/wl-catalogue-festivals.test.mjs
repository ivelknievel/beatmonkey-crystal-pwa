import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const cratesJs = stripTypeScriptTypes(readFileSync('src/whitelabel/lib/festivalCrates.ts', 'utf8'));
const { groupFestivalCrates } = await import('data:text/javascript;base64,' + Buffer.from(cratesJs).toString('base64'));

const helperJs = stripTypeScriptTypes(readFileSync('src/whitelabel/lib/catalogueFestivals.ts', 'utf8'));
const { buildFestivalTabRows, filterFestivalTabRows, UNSORTED_CRATE_KEY } = await import(
  'data:text/javascript;base64,' + Buffer.from(helperJs).toString('base64'),
);

const set = (id, title, festivalName = null, festival = undefined) => ({ id, title, festivalName, festival });

test('buildFestivalTabRows preserves Dig crate order (festivals then venues) with Unsorted last', () => {
  const grouped = groupFestivalCrates([
    set('1', 'DJ A @ EDC Las Vegas 2026', 'EDC Las Vegas'),
    set('2', 'DJ B @ EDC Mexico 2025', 'EDC'),
    set('3', 'DJ C @ Tomorrowland 2026', 'Tomorrowland'),
    set('4', 'DJ D @ Brooklyn Storehouse'),
    set('5', 'DJ E live at Brooklyn Storehouse'),
    set('6', 'DJ F – White Label Session'),
    set('7', 'DJ G – Warehouse Mix'),
  ]);

  const rows = buildFestivalTabRows(grouped);
  assert.deepEqual(
    rows.map(r => [r.key, r.label, r.kind, r.logoName, r.subtitle, r.sets.length]),
    [
      ['festival:edc', 'EDC', 'festival', 'EDC Las Vegas', 'detected from set titles', 2],
      ['festival:tomorrowland', 'Tomorrowland', 'festival', 'Tomorrowland', 'detected from set titles', 1],
      ['venue:brooklyn-storehouse', 'Brooklyn Storehouse', 'venue', '', 'recurring venue', 2],
      [UNSORTED_CRATE_KEY, 'Unsorted', 'unsorted', '', 'sets without a known event · white labels', 2],
    ],
  );
  assert.equal(rows.at(-1).key, UNSORTED_CRATE_KEY);
});

test('buildFestivalTabRows still places Unsorted last when there are zero unsorted sets', () => {
  const grouped = groupFestivalCrates([
    set('1', 'DJ A @ Awakenings 2026', 'Awakenings'),
  ]);
  const rows = buildFestivalTabRows(grouped);
  assert.deepEqual(rows.map(r => [r.label, r.sets.length]), [
    ['Awakenings', 1],
    ['Unsorted', 0],
  ]);
});

test('filterFestivalTabRows filters by label case-insensitively and matches Unsorted aliases', () => {
  const grouped = groupFestivalCrates([
    set('1', 'DJ A @ EDC Las Vegas 2026', 'EDC Las Vegas'),
    set('2', 'DJ B @ Sónar Barcelona 2025', 'Sónar'),
    set('3', 'DJ C @ Brooklyn Storehouse'),
    set('4', 'DJ D live at Brooklyn Storehouse'),
    set('5', 'DJ E – Studio Session'),
  ]);
  const rows = buildFestivalTabRows(grouped);

  assert.deepEqual(filterFestivalTabRows(rows, '').map(r => r.label), ['EDC', 'Sónar', 'Brooklyn Storehouse', 'Unsorted']);
  assert.deepEqual(filterFestivalTabRows(rows, '   ').map(r => r.label), ['EDC', 'Sónar', 'Brooklyn Storehouse', 'Unsorted']);
  assert.deepEqual(filterFestivalTabRows(rows, 'edc').map(r => r.label), ['EDC']);
  assert.deepEqual(filterFestivalTabRows(rows, 'EDC').map(r => r.label), ['EDC']);
  assert.deepEqual(filterFestivalTabRows(rows, 'sonar').map(r => r.label), ['Sónar']);
  assert.deepEqual(filterFestivalTabRows(rows, 'brooklyn').map(r => r.label), ['Brooklyn Storehouse']);

  for (const alias of ['unsorted', 'UNSORTED', 'no event', 'No Event', 'misc', 'MISC']) {
    assert.deepEqual(filterFestivalTabRows(rows, alias).map(r => r.label), ['Unsorted'], `alias: ${alias}`);
  }

  assert.deepEqual(filterFestivalTabRows(rows, 'does-not-exist'), []);
});
