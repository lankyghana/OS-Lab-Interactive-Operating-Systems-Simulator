import { expect, test } from '@playwright/test';

test('tapping a lab card on the dashboard opens that lab', async ({ page, isMobile }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle'); // let React hydrate before tapping
  const card = page.getByRole('article', { name: /^Process Management\./ });
  if (isMobile) await card.tap(); // a real touch pointer, not an emulated mouse click
  else await card.click();
  await expect(page).toHaveURL(/\/process$/);
});

test('the overlay button still opens the lab without double navigation', async ({ page, isMobile }) => {
  test.skip(isMobile, 'overlay buttons are hover/focus-revealed');
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const card = page.getByRole('article', { name: /^CPU Scheduling\./ });
  await card.hover();
  await card.getByRole('button', { name: 'Open lab' }).click();
  await expect(page).toHaveURL(/\/cpu$/);
});
