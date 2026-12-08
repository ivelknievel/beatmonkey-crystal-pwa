import { test, expect, type Locator } from '@playwright/test';
import { fixtures, login, clean, tab } from './fixtures';

const RECORDS: ReadonlyArray<{ id: string; color: string; rgb: [number, number, number]; name: string; whiteSleeve?: boolean }> = [
  { id: 'fx-album-01', color: '#0b0b0b', rgb: [11, 11, 11], name: 'black' },
  { id: 'fx-album-02', color: '#1746a0', rgb: [23, 70, 160], name: 'blue' },
  { id: 'fx-album-03', color: '#b88a27', rgb: [184, 138, 39], name: 'gold', whiteSleeve: true },
  { id: 'fx-album-04', color: '#711b2b', rgb: [113, 27, 43], name: 'wine' },
];

async function expectDiscBody(disc: Locator, id: string, color: string, rgb: [number, number, number]) {
  await expect(disc).toHaveAttribute('data-vinyl-id', id);
  await expect(disc).toHaveAttribute('data-vinyl-color', color);
  const style = await disc.evaluate(e => {
    const cs = getComputedStyle(e);
    return { bgColor: cs.backgroundColor, bgImage: cs.backgroundImage };
  });
  expect(style.bgColor).toBe(`rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`);
  expect(style.bgImage).toContain('repeating-radial-gradient');
}

// Synthetic fixture only; exercises the actual detail, player store and canvas.
test('set identity controls sleeve and player through playback and track changes', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  await login(page);
  for (const r of RECORDS) {
    await page.goto(`/wl-dev/dig/set/${r.id}`);
    const disc = page.locator('.sleevebig .vinyl');
    await expectDiscBody(disc, r.id, r.color, r.rgb);
    expect(await disc.evaluate(e => getComputedStyle(e).backgroundImage)).toContain('conic-gradient');
    if (r.whiteSleeve) {
      await expectDiscBody(page.locator('.sleevebig .cover .hole'), r.id, r.color, r.rgb);
    }
    await page.locator('.sleevebig').screenshot({ path: info.outputPath(`${r.id}-detail.png`), animations: 'disabled' });
  }
  // White-label sleeve thumbnail in Catalogue also carries the set's vinyl color (not label/sleeve).
  await tab(page, 'Catalogue').click();
  const whiteThumbDisc = page.locator('.row', { hasText: 'Fixture DJ 03' }).locator('.th-white .th-disc');
  await expectDiscBody(whiteThumbDisc, 'fx-album-03', '#b88a27', [184, 138, 39]);

  // Gold detail -> real audio load -> player, then an in-set cue change on legitimate black.
  await page.goto('/wl-dev/dig/set/fx-album-03');
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expectDiscBody(page.getByTestId('wl-minideck').locator('.minirec'), 'fx-album-03', '#b88a27', [184, 138, 39]);
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  const rec = page.getByTestId('wl-platter').locator('.rec');
  await expect(rec).toHaveAttribute('data-vinyl-id', 'fx-album-03');
  await expect(rec).toHaveAttribute('data-vinyl-color', '#b88a27');
  // Verify a real canvas pixel (not merely the data attribute) once the drawing effect ran.
  await expect.poll(() => rec.locator('canvas').evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(300, 25, 1, 1).data].slice(0, 3).every((v, i) => v >= [184, 138, 39][i] && v <= [225, 185, 115][i]))).toBe(true);
  await page.getByTestId('wl-booth').screenshot({ path: info.outputPath('gold-player.png'), animations: 'disabled' });
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Close player' }).click();

  await page.goto('/wl-dev/dig/set/fx-album-01');
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expectDiscBody(page.getByTestId('wl-minideck').locator('.minirec'), 'fx-album-01', '#0b0b0b', [11, 11, 11]);
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  const b = page.getByTestId('wl-booth');
  await expect(b.locator('.rec')).toHaveAttribute('data-vinyl-color', '#0b0b0b');
  await expect(b.getByTestId('wl-booth-now')).toContainText('TRACK 1/5');
  await b.getByRole('button', { name: 'Next track in set' }).click();
  await expect(b.getByTestId('wl-booth-now')).toContainText('TRACK 2/5');
  await expect(b.locator('.rec')).toHaveAttribute('data-vinyl-id', 'fx-album-01');
  await expect(b.locator('.rec')).toHaveAttribute('data-vinyl-color', '#0b0b0b');
  await clean(watch, page);
});

test('same set uses consistent vinyl color across ResumeCard, MiniDeck, Booth, and SetScreen', async ({ page, context }, info) => {
  // Cold-restore a non-black set (fx-album-04 -> #711b2b wine) via Subsonic playQueue (songId !== albumId).
  const watch = await fixtures(context, page, { restoreAt: 90, restoreSetId: 'fx-album-04' });
  await login(page);

  const resumeDisc = page.locator('.rcard .rec .disc');
  const miniDisc = page.getByTestId('wl-minideck').locator('.minirec');
  await expect(resumeDisc).toBeVisible();
  await expect(miniDisc).toBeVisible();
  // Capture Dig screen showing both ResumeCard ("On the turntable") and bottom MiniDeck together.
  await page.screenshot({ path: info.outputPath('wine-dig-resume-minideck.png'), animations: 'disabled' });

  await expectDiscBody(resumeDisc, 'fx-album-04', '#711b2b', [113, 27, 43]);
  await expectDiscBody(miniDisc, 'fx-album-04', '#711b2b', [113, 27, 43]);

  // Open Booth from MiniDeck: platter matches the exact same canonical set identity and color.
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  const boothRec = page.getByTestId('wl-platter').locator('.rec');
  await expect(boothRec).toHaveAttribute('data-vinyl-id', 'fx-album-04');
  await expect(boothRec).toHaveAttribute('data-vinyl-color', '#711b2b');
  await expect.poll(() => boothRec.locator('canvas').evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(300, 25, 1, 1).data].slice(0, 3).every((v, i) => v >= [113, 27, 43][i] && v <= [165, 85, 100][i]))).toBe(true);
  await page.getByTestId('wl-booth').screenshot({ path: info.outputPath('wine-booth.png'), animations: 'disabled' });
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Close player' }).click();

  // Navigate to SetScreen directly from ResumeCard: open sleeve matches and navigation works.
  await page.locator('.rcard .rcard-open').click();
  await expect(page).toHaveURL(/\/wl-dev\/dig\/set\/fx-album-04$/);
  await expectDiscBody(page.locator('.sleevebig .vinyl'), 'fx-album-04', '#711b2b', [113, 27, 43]);
  await page.locator('.sleevebig').screenshot({ path: info.outputPath('wine-setscreen.png'), animations: 'disabled' });

  // Switch to another color (fx-album-02 -> #1746a0 blue) and advance into resume-eligible position.
  await page.goto('/wl-dev/dig/set/fx-album-02');
  await expectDiscBody(page.locator('.sleevebig .vinyl'), 'fx-album-02', '#1746a0', [23, 70, 160]);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expectDiscBody(miniDisc, 'fx-album-02', '#1746a0', [23, 70, 160]);
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  await expect(boothRec).toHaveAttribute('data-vinyl-id', 'fx-album-02');
  await expect(boothRec).toHaveAttribute('data-vinyl-color', '#1746a0');
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Forward 30 seconds' }).click();
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Forward 30 seconds' }).click();
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Close player' }).click();

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(resumeDisc).toBeVisible();
  await page.screenshot({ path: info.outputPath('blue-dig-resume-minideck.png'), animations: 'disabled' });
  await expectDiscBody(resumeDisc, 'fx-album-02', '#1746a0', [23, 70, 160]);
  await expectDiscBody(miniDisc, 'fx-album-02', '#1746a0', [23, 70, 160]);

  // Verify legitimate black (fx-album-01 -> #0b0b0b) is preserved across ResumeCard and MiniDeck too.
  await page.goto('/wl-dev/dig/set/fx-album-01');
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Forward 30 seconds' }).click();
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Forward 30 seconds' }).click();
  await page.getByTestId('wl-booth').getByRole('button', { name: 'Close player' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(resumeDisc).toBeVisible();
  await expectDiscBody(resumeDisc, 'fx-album-01', '#0b0b0b', [11, 11, 11]);
  await expectDiscBody(miniDisc, 'fx-album-01', '#0b0b0b', [11, 11, 11]);
  await page.screenshot({ path: info.outputPath('black-dig-resume-minideck.png'), animations: 'disabled' });

  await clean(watch, page);
});
