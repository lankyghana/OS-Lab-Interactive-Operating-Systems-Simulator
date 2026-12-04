import { expect, test } from '@playwright/test';

test('Help & Feedback is in the navigation and opens', async ({ page, isMobile }) => {
  await page.goto('/');
  if (isMobile) await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('link', { name: 'Help & Feedback' }).last().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Help & Feedback' })).toBeVisible();
});

test('FAQ answers expand and collapse', async ({ page }) => {
  await page.goto('/help');
  const item = page.locator('details', { hasText: 'Do I need an account?' });
  await expect(item).not.toHaveAttribute('open', '');
  await item.getByText('Do I need an account?').click();
  await expect(item).toHaveAttribute('open', '');
  await expect(item.getByText('works as a guest')).toBeVisible();
});

// The default build has no NEXT_PUBLIC_API_URL, so the form falls back to the user's mail app.
test('without a server the form offers a prefilled email to the feedback address', async ({ page }) => {
  await page.goto('/help');
  await page.waitForLoadState('networkidle'); // let React hydrate before typing into controlled inputs
  const send = page.getByRole('link', { name: 'Email this message' });
  await expect(send).toHaveAttribute('aria-disabled', 'true');

  await page.getByLabel('What is it about?').selectOption('idea');
  await page.getByLabel('Your message').fill('Please add a deadlock simulator.');
  await expect(send).toHaveAttribute('aria-disabled', 'false');

  const href = (await send.getAttribute('href')) ?? '';
  expect(href.startsWith('mailto:feedback@simulator.lankystocks.com?')).toBe(true);
  const params = new URL(href).searchParams;
  expect(params.get('subject')).toContain('idea');
  expect(params.get('body')).toContain('Please add a deadlock simulator.');
});
