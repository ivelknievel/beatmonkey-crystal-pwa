import { test, expect } from '@playwright/test';
import { fixtures, login, clean } from './fixtures';

// Synthetic fixture only; exercises the actual detail, player store and canvas.
test('set identity controls sleeve and player through playback and track changes', async ({page, context}, info) => {
  const watch = await fixtures(context, page);
  await login(page);
  const records = [
    ['fx-album-01', '#0b0b0b'], ['fx-album-02', '#1746a0'],
    ['fx-album-03', '#b88a27'], ['fx-album-04', '#711b2b'],
  ];
  for (const [id, color] of records) {
    await page.goto(`/wl-dev/dig/set/${id}`);
    const disc = page.locator('.sleevebig .vinyl');
    await expect(disc).toHaveAttribute('data-vinyl-id', id);
    await expect(disc).toHaveAttribute('data-vinyl-color', color);
    expect(await disc.evaluate(e => getComputedStyle(e).backgroundImage)).toContain('repeating-radial-gradient');
    expect(await disc.evaluate(e => getComputedStyle(e).backgroundImage)).toContain('conic-gradient');
    await page.locator('.sleevebig').screenshot({path: info.outputPath(`${id}-detail.png`), animations:'disabled'});
  }
  // Gold detail -> real audio load -> player, then an in-set cue change.
  await page.goto('/wl-dev/dig/set/fx-album-03');
  await page.getByRole('button', {name:'Play set', exact:true}).click();
  await page.getByTestId('wl-minideck').getByRole('button',{name:/^Open player:/}).click();
  const rec = page.getByTestId('wl-platter').locator('.rec');
  await expect(rec).toHaveAttribute('data-vinyl-id','fx-album-03');
  await expect(rec).toHaveAttribute('data-vinyl-color','#b88a27');
  // Verify a real canvas pixel (not merely the data attribute) once the drawing effect ran.
  await expect.poll(() => rec.locator('canvas').evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(300,25,1,1).data].slice(0,3).every((v,i) => v >= [184,138,39][i] && v <= [225,185,115][i]))).toBe(true);
  await page.getByTestId('wl-booth').screenshot({path:info.outputPath('gold-player.png'), animations:'disabled'});
  await page.getByTestId('wl-booth').getByRole('button',{name:'Close player'}).click();
  await page.goto('/wl-dev/dig/set/fx-album-01');
  await page.getByRole('button',{name:'Play set',exact:true}).click();
  await page.getByTestId('wl-minideck').getByRole('button',{name:/^Open player:/}).click();
  const b=page.getByTestId('wl-booth');
  await expect(b.locator('.rec')).toHaveAttribute('data-vinyl-color','#0b0b0b');
  await expect(b.getByTestId('wl-booth-now')).toContainText('TRACK 1/5');
  await b.getByRole('button',{name:'Next track in set'}).click();
  await expect(b.getByTestId('wl-booth-now')).toContainText('TRACK 2/5');
  await expect(b.locator('.rec')).toHaveAttribute('data-vinyl-id','fx-album-01');
  await expect(b.locator('.rec')).toHaveAttribute('data-vinyl-color','#0b0b0b');
  await clean(watch,page);
});
