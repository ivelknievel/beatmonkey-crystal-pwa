import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const js = stripTypeScriptTypes(readFileSync('src/whitelabel/lib/festivalCrates.ts', 'utf8'));
const { groupFestivalCrates } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const set = (id, title, festivalName = null, festival = undefined) => ({ id, title, festivalName, festival });

test('EDC aliases share one crate without rewriting any edition or double-counting sets', () => {
  const vegas = set('1', 'Cosmic Gate @ EDC Las Vegas 2026', 'EDC Las Vegas');
  const mexico = set('2', 'EDC México 2025', 'EDC');
  const thai = set('3', 'DJ at Electric-Daisy-Carnival Thailand');
  const falseMatch = set('4', 'Redcar Road DJ Set');
  const { crates, unsorted } = groupFestivalCrates([vegas, mexico, thai, vegas, falseMatch]);
  assert.deepEqual(crates, [{ key: 'festival:edc', kind: 'festival', label: 'EDC', logoName: 'EDC Las Vegas', sets: [vegas, mexico, thai] }]);
  assert.deepEqual(unsorted, [falseMatch]);
});

test('festival families group editions, but artists and similarly named concepts stay separate', () => {
  const { crates, unsorted } = groupFestivalCrates([
    set('1', 'Ultra Music Festival Miami 2025', 'Ultra Music Festival'),
    set('2', 'DJ at Ultra Europe 2026', 'Ultra'),
    set('3', 'Ultra Naté warehouse set', 'Ultra'),
    set('4', 'Tomorrowland Winter'),
    set('5', 'Tomorrowland Brasil'),
    set('6', 'Timewarp Mannheim'),
    set('7', 'Live recording', null, 'Time Warp New York'),
    set('8', 'Altered Circle @ Mystic Bay', 'Mystic Bay'),
    set('9', 'DJ at Sónar Istanbul', 'Sonar Istanbul'),
    set('10', 'Unknown', null, 'festival live'),
    set('11', 'Other set', null, 'ar-hc3sUbCVxCwgVn4x'),
    set('12', 'Sónar Barcelona 2024', 'Sónar'),
  ]);
  assert.deepEqual(crates.map(c => [c.label, c.sets.length]), [
    ['Sónar', 2], ['Time Warp', 2], ['Tomorrowland', 2], ['Ultra Music Festival', 2], ['Mystic Bay', 1],
  ]);
  assert.deepEqual(unsorted.map(s => s.id), ['3', '10', '11']);
});

test('groups recurring event names found in the library without grouping venue or generic titles', () => {
  const cases = [
    ['LIEF Festival 2026 - Main Stage', 'LIEF Festival'],
    ['LIEF Festival 2026', 'LIEF Festival'],
    ['SIDEPIECE LIVE @lollapalooza Perry Stage 2026', 'Lollapalooza'],
    ['Live Bonnaroo Music and Arts Festival, 2009', 'Bonnaroo'],
    ['Historic Virginia Key Beach Park for We Belong Here： Miami', 'We Belong Here'],
    ['Eli Brown at the Brooklyn Army Terminal for We Belong Here: Brooklyn 2026', 'We Belong Here'],
    ['Daytrip Los Angeles', 'Day Trip'],
    ['SIDEPIECE b2b WESTEND LIVE @DAY TRIP 2026', 'Day Trip'],
    ['DJs taking a day trip to London', null],
    ['LIVE from The Concourse Project', null],
    ['North Sea Jazz Festival 2009', 'North Sea Jazz Festival'],
    ['Live From DnB Allstars 360°', 'DnB Allstars 360°'],
    ['HANA | Anjunadeep Open Air: The Gorge Amphitheatre 2026 at #ABGT700', 'Group Therapy 700'],
    ['ARGY pres. NEWORLD @ VSNZ Winter Arc 2026', 'VSNZ Winter Arc'],
  ];
  for (const [title, expected] of cases) {
    const { crates, unsorted } = groupFestivalCrates([{ id: 'one', title, festivalName: null }]);
    assert.equal(crates[0]?.label ?? null, expected, title);
    assert.equal(unsorted.length, expected ? 0 : 1, title);
  }
});

test('groups recurring venues, preserves festival memberships and ignores one-offs or shared cities', () => {
  const item = (id, title) => ({ id, title, festivalName: null });
  const a = item('1', 'A at Brooklyn Storehouse for We Belong Here 2026');
  const b = item('2', 'B live at Brooklyn Storehouse');
  const c = item('3', 'C live in Brooklyn');
  const d = item('4', 'D live at HÏ IBIZA');
  const { crates, unsorted } = groupFestivalCrates([a, b, b, c, d]);
  assert.deepEqual(crates.map(x => [x.label, x.kind, x.sets.map(y => y.id)]), [
    ['We Belong Here', 'festival', ['1']],
    ['Brooklyn Storehouse', 'venue', ['1', '2']],
  ]);
  assert.deepEqual(unsorted.map(x => x.id), ['3', '4']);
});
