import { test, expect, type Locator } from '@playwright/test';
import { fixtures, login, clean, tab } from './fixtures';

const RECORDS: ReadonlyArray<{
  id: string;
  color: string;
  rgb: [number, number, number];
  plateIndex: number;
  plateId: string;
  name: string;
  whiteSleeve?: boolean;
}> = [
  { id: 'fx-album-01', color: '#0b0b0b', rgb: [11, 11, 11], plateIndex: 5, plateId: '06-acid-core', name: 'black' },
  { id: 'fx-album-02', color: '#1746a0', rgb: [23, 70, 160], plateIndex: 4, plateId: '05-cherry-splatter', name: 'blue' },
  { id: 'fx-album-03', color: '#b88a27', rgb: [184, 138, 39], plateIndex: 3, plateId: '04-cobalt-current', name: 'gold', whiteSleeve: true },
  { id: 'fx-album-04', color: '#711b2b', rgb: [113, 27, 43], plateIndex: 10, plateId: '11-op-art', name: 'wine' },
];

async function expectDiscBody(
  disc: Locator,
  r: { id: string; color: string; rgb: [number, number, number]; plateIndex: number; plateId: string },
  opts?: { sheen?: boolean },
) {
  await expect(disc).toHaveAttribute('data-vinyl-id', r.id);
  await expect(disc).toHaveAttribute('data-vinyl-color', r.color);
  await expect(disc).toHaveAttribute('data-vinyl-plate', r.plateId);
  await expect(disc).toHaveAttribute('data-vinyl-plate-index', String(r.plateIndex));
  const style = await disc.evaluate(e => {
    const cs = getComputedStyle(e);
    return { bgColor: cs.backgroundColor, bgImage: cs.backgroundImage };
  });
  expect(style.bgColor).toBe(`rgb(${r.rgb[0]}, ${r.rgb[1]}, ${r.rgb[2]})`);
  expect(style.bgImage).toContain('repeating-radial-gradient');
  if (opts?.sheen) expect(style.bgImage).toContain('conic-gradient');
  // Actual hashed Vite .webp asset URL in computed CSS background-image
  expect(style.bgImage).toMatch(new RegExp(`url\\("[^"]*${r.plateId}[^"]*\\.webp"\\)`));
}

async function expectBoothCanvasPlate(
  rec: Locator,
  r: { id: string; color: string; plateIndex: number; plateId: string },
) {
  await expect(rec).toHaveAttribute('data-vinyl-id', r.id);
  await expect(rec).toHaveAttribute('data-vinyl-color', r.color);
  await expect(rec).toHaveAttribute('data-vinyl-plate', r.plateId);
  await expect(rec).toHaveAttribute('data-vinyl-plate-index', String(r.plateIndex));
  await expect(rec).toHaveAttribute('data-vinyl-plate-loaded', '1');
  // Sample multiple pixels across the vinyl groove annulus (radius ~210px) and verify
  // the canvas drew textured plate artwork (non-uniform RGB variance + non-transparent) and black rim.
  const metrics = await rec.locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext('2d')!;
    const pts: number[][] = [];
    for (let deg = 0; deg < 360; deg += 30) {
      const rad = (deg * Math.PI) / 180;
      const x = Math.round(300 + Math.cos(rad) * 210);
      const y = Math.round(300 + Math.sin(rad) * 210);
      const d = ctx.getImageData(x, y, 1, 1).data;
      pts.push([d[0], d[1], d[2], d[3]]);
    }
    const rim = [...ctx.getImageData(300, 7, 1, 1).data];
    const spread = pts.reduce((acc, p) => acc + Math.abs(p[0] - pts[0][0]) + Math.abs(p[1] - pts[0][1]) + Math.abs(p[2] - pts[0][2]), 0);
    return { pts, rim, spread };
  });
  expect(metrics.pts.every(p => p[3] === 255)).toBe(true);
  expect(metrics.spread).toBeGreaterThan(40);
  // Outer rim stroke (#000) stays intact
  expect(metrics.rim[0]).toBeLessThan(40);
  expect(metrics.rim[1]).toBeLessThan(40);
  expect(metrics.rim[2]).toBeLessThan(40);
  return metrics.pts;
}

// Synthetic fixture only; exercises the actual detail, player store, CSS and canvas across all 6 surfaces.
test('set identity controls 15 Flow vinyl plates across all surfaces, reload, playback and track changes', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  await login(page);
  for (const r of RECORDS) {
    await page.goto(`/wl-dev/dig/set/${r.id}`);
    const disc = page.locator('.sleevebig .vinyl');
    await expectDiscBody(disc, r, { sheen: true });
    if (r.whiteSleeve) {
      await expectDiscBody(page.locator('.sleevebig .cover .hole'), r);
    }
    await page.locator('.sleevebig').screenshot({ path: info.outputPath(`${r.id}-detail.png`), animations: 'disabled' });
  }
  // Reload stability on SetScreen: same canonical set ID keeps exact same Flow plate and CSS URL.
  const r3 = RECORDS[2];
  await page.goto(`/wl-dev/dig/set/${r3.id}`);
  await expectDiscBody(page.locator('.sleevebig .vinyl'), r3, { sheen: true });
  await page.reload();
  await expectDiscBody(page.locator('.sleevebig .vinyl'), r3, { sheen: true });
  await expectDiscBody(page.locator('.sleevebig .cover .hole'), r3);

  // White-label sleeve thumbnail in Catalogue also carries the exact same Flow vinyl plate.
  await tab(page, 'Catalogue').click();
  const whiteThumbDisc = page.locator('.row', { hasText: 'Fixture DJ 03' }).locator('.th-white .th-disc');
  await expectDiscBody(whiteThumbDisc, r3);

  // Detail -> real audio load -> MiniDeck & Booth canvas, then switch set & in-set cue change.
  await page.goto(`/wl-dev/dig/set/${r3.id}`);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expectDiscBody(page.getByTestId('wl-minideck').locator('.minirec'), r3, { sheen: true });
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  const rec = page.getByTestId('wl-platter').locator('.rec');
  const px3 = await expectBoothCanvasPlate(rec, r3);
  await page.getByTestId('wl-booth').screenshot({ path: info.outputPath('fx03-cobalt-booth.png'), animations: 'disabled' });
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Close player' }).click();

  const r1 = RECORDS[0];
  await page.goto(`/wl-dev/dig/set/${r1.id}`);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expectDiscBody(page.getByTestId('wl-minideck').locator('.minirec'), r1, { sheen: true });
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  const b = page.getByTestId('wl-booth');
  const px1 = await expectBoothCanvasPlate(b.locator('.rec'), r1);
  // Distinct sets render genuinely distinct canvas textures
  expect(px1).not.toEqual(px3);
  await expect(b.getByTestId('wl-booth-now')).toContainText('TRACK 1/5');
  await b.getByRole('button', { name: 'Next track in set' }).click();
  await expect(b.getByTestId('wl-booth-now')).toContainText('TRACK 2/5');
  await expectBoothCanvasPlate(b.locator('.rec'), r1);
  await page.getByTestId('wl-booth').screenshot({ path: info.outputPath('fx01-acid-booth.png'), animations: 'disabled' });
  await clean(watch, page);
});

test('same set uses consistent Flow vinyl plate across ResumeCard, MiniDeck, Booth, and SetScreen', async ({ page, context }, info) => {
  const r4 = RECORDS[3];
  const r2 = RECORDS[1];
  const r1 = RECORDS[0];
  // Cold-restore fx-album-04 via Subsonic playQueue (songId !== albumId).
  const watch = await fixtures(context, page, { restoreAt: 90, restoreSetId: r4.id });
  await login(page);

  const resumeDisc = page.locator('.rcard .rec .disc');
  const miniDisc = page.getByTestId('wl-minideck').locator('.minirec');
  await expect(resumeDisc).toBeVisible();
  await expect(miniDisc).toBeVisible();
  await page.screenshot({ path: info.outputPath('fx04-opart-dig-resume-minideck.png'), animations: 'disabled' });

  await expectDiscBody(resumeDisc, r4, { sheen: true });
  await expectDiscBody(miniDisc, r4, { sheen: true });

  // Open Booth from MiniDeck: platter matches the exact same canonical set identity and Flow plate.
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  const boothRec = page.getByTestId('wl-platter').locator('.rec');
  await expectBoothCanvasPlate(boothRec, r4);
  await page.getByTestId('wl-booth').screenshot({ path: info.outputPath('fx04-opart-booth.png'), animations: 'disabled' });
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Close player' }).click();

  // Navigate to SetScreen directly from ResumeCard: open sleeve matches and navigation works.
  await page.locator('.rcard .rcard-open').click();
  await expect(page).toHaveURL(/\/wl-dev\/dig\/set\/fx-album-04$/);
  await expectDiscBody(page.locator('.sleevebig .vinyl'), r4, { sheen: true });
  await page.locator('.sleevebig').screenshot({ path: info.outputPath('fx04-opart-setscreen.png'), animations: 'disabled' });

  // Switch to fx-album-02 (05-cherry-splatter) and advance into resume-eligible position.
  await page.goto(`/wl-dev/dig/set/${r2.id}`);
  await expectDiscBody(page.locator('.sleevebig .vinyl'), r2, { sheen: true });
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expectDiscBody(miniDisc, r2, { sheen: true });
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  await expectBoothCanvasPlate(boothRec, r2);
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Forward 30 seconds' }).click();
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Forward 30 seconds' }).click();
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Close player' }).click();

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(resumeDisc).toBeVisible();
  await page.screenshot({ path: info.outputPath('fx02-cherry-dig-resume-minideck.png'), animations: 'disabled' });
  await expectDiscBody(resumeDisc, r2, { sheen: true });
  await expectDiscBody(miniDisc, r2, { sheen: true });

  // Switch to fx-album-01 (06-acid-core) and verify ResumeCard and MiniDeck match too.
  await page.goto(`/wl-dev/dig/set/${r1.id}`);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Forward 30 seconds' }).click();
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Forward 30 seconds' }).click();
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Close player' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(resumeDisc).toBeVisible();
  await expectDiscBody(resumeDisc, r1, { sheen: true });
  await expectDiscBody(miniDisc, r1, { sheen: true });
  await page.screenshot({ path: info.outputPath('fx01-acid-dig-resume-minideck.png'), animations: 'disabled' });

  await clean(watch, page);
});
