import { test, expect } from '@playwright/test';
for (const viewport of [{width:320,height:700}, {width:390,height:844}, {width:1280,height:800}]) {
 test(`Android booth layout ${viewport.width}`, async ({page}) => {
  await page.setViewportSize(viewport);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto(`http://127.0.0.1:${process.env.WL_TEST_PORT || 4186}/wl-demo/dig/set/fx-album-01`);
  await page.getByRole('button',{name:'Play set',exact:true}).click();
  await page.getByTestId('wl-minideck').getByRole('button',{name:/^Open player:/}).click();
  const booth = page.getByTestId('wl-booth');
  await expect.poll(async () => (await page.getByTestId("wl-platter").boundingBox())?.width ?? 0).toBeGreaterThan(viewport.width === 320 ? 200 : 260);
  const platter = await page.getByTestId('wl-platter').boundingBox();
  const row = await booth.locator('.cuebar').boundingBox();
  const box = await booth.boundingBox();
  console.log({viewport,platter,row,box});
  expect(platter!.width).toBeGreaterThan(viewport.width === 320 ? 200 : 260);
  await expect(booth.locator('.peek')).toHaveCount(0);
  expect(row!.y + row!.height).toBeLessThanOrEqual(box!.y + box!.height + 1);
  await page.screenshot({path:`/home/ivo/wl-layout-${viewport.width}.png`});
  await booth.getByRole('button',{name:/^Open tracklist,/}).click();
  await expect(page.getByTestId('wl-booth-sheet')).toHaveAttribute('data-state','half');
  await booth.getByRole('button',{name:'Close tracklist'}).click();
  await expect(page.getByTestId('wl-booth-sheet')).toHaveAttribute('data-state','closed');
  await booth.getByRole('button',{name:'Pause',exact:true}).click();
  await expect(booth.getByRole('button',{name:'Play',exact:true})).toBeVisible();
 });
}
