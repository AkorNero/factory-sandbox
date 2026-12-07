import { expect, test, type Page } from '@playwright/test';

// Fixed clock: Monday 16 November 2026, 10:15 in Berlin. The Routine rules (what is saved, which Events are reused,
// which Tasks are skipped) are unit-tested in the core; these tests only check that the Routines sheet reaches them.
const NOW = new Date('2026-11-16T10:15:00+01:00');

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: NOW });
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
});

async function type(page: Page, placeholder: string, text: string) {
  const field = page.getByPlaceholder(placeholder);
  await field.fill(text);
  await field.press('Enter');
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Routines' });
const openRoutines = (page: Page) => page.getByRole('button', { name: 'Routines', exact: true }).click();
const chip = (page: Page, name: RegExp) => page.getByRole('navigation', { name: 'Upcoming' }).getByRole('button', { name });
const toast = (page: Page) => page.locator('.toast');

/** Today: Gym 18–19 holding Stretch, and Call mum in Anytime. */
async function gymDay(page: Page) {
  await type(page, '+ Event, e.g. Gym 18-19', 'Gym 18-19');
  await type(page, '+ Task in Gym', 'Stretch');
  await type(page, '+ Task today', 'Call mum');
}

async function saveToday(page: Page, name: string, untick: RegExp[] = []) {
  await openRoutines(page);
  await sheet(page).getByRole('button', { name: 'Save Mon 16 Nov as a Routine' }).click();
  for (const item of untick) await sheet(page).getByRole('checkbox', { name: item }).uncheck();
  await sheet(page).getByLabel('Routine name').fill(name);
  await sheet(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toast(page)).toContainText(`Saved “${name}”`);
}

test('saving a day from the checklist, then adding it to another day after a confirmation', async ({ page }) => {
  await gymDay(page);
  await openRoutines(page);
  await expect(sheet(page)).toContainText('No Routines yet');

  await sheet(page).getByRole('button', { name: 'Save Mon 16 Nov as a Routine' }).click();
  // everything starts ticked; unticking the Event unticks its items, and ticking one back saves it Unplaced
  await expect(sheet(page)).toContainText('1 Event · 2 items ticked');
  await sheet(page).getByRole('checkbox', { name: /Gym/ }).uncheck();
  await expect(sheet(page).getByRole('checkbox', { name: /Stretch/ })).not.toBeChecked();
  await sheet(page).getByRole('checkbox', { name: /Stretch/ }).check();
  await expect(sheet(page)).toContainText('saved Unplaced');
  await sheet(page).getByRole('checkbox', { name: /Gym/ }).check();
  await expect(sheet(page)).not.toContainText('saved Unplaced');

  await sheet(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet(page)).toContainText('Give the Routine a name.');
  await sheet(page).getByLabel('Routine name').fill('Gym day');
  await sheet(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toast(page)).toContainText('Saved “Gym day”');
  await expect(sheet(page)).toContainText('Gym day');
  await expect(sheet(page)).toContainText('1 Event · 2 Tasks');
  await sheet(page).getByRole('button', { name: 'Close' }).click();

  await chip(page, /Tuesday 17 November/).click();
  await openRoutines(page);
  await sheet(page).getByRole('button', { name: 'Add to Tue 17 Nov' }).click();
  await expect(sheet(page)).toContainText('Add “Gym day” to Tue 17 Nov?');
  await expect(sheet(page)).toContainText('+1 Event · +2 Tasks');
  await sheet(page).getByRole('button', { name: 'Add', exact: true }).click();

  await expect(sheet(page)).toHaveCount(0);
  await expect(toast(page)).toContainText('Added “Gym day” to Tue 17 Nov');
  await expect(page.getByTestId('tab-panel')).toContainText('Gym');
  await expect(page.getByTestId('tab-panel')).toContainText('Stretch');
  await expect(page.getByRole('region', { name: /Not placed/ })).toContainText('Call mum');
});

test('adding a Routine to a day that already has all of it says so, with only Close', async ({ page }) => {
  await gymDay(page);
  // an Unplaced Task is always added again, so this Routine holds only Gym and the Task placed in it
  await saveToday(page, 'Gym day', [/Call mum/]);

  await sheet(page).getByRole('button', { name: 'Add to Mon 16 Nov' }).click();

  await expect(sheet(page)).toContainText('Everything in “Gym day” is already on Mon 16 Nov.');
  await expect(sheet(page).getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
  await sheet(page).getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(sheet(page)).toHaveCount(0);
});

test('a Routine can be renamed, replaced with the open day, and deleted after asking', async ({ page }) => {
  await gymDay(page);
  await saveToday(page, 'Gym day');

  await sheet(page).getByRole('button', { name: /Gym day/ }).click();
  await expect(sheet(page)).toContainText('Stretch');
  await sheet(page).getByRole('button', { name: 'Rename' }).click();
  await sheet(page).getByLabel('Routine name').fill('Leg day');
  await sheet(page).getByRole('button', { name: 'Rename' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Leg day' })).toBeVisible();

  await sheet(page).getByRole('button', { name: 'Replace with Mon 16 Nov' }).click();
  await sheet(page).getByRole('checkbox', { name: /Gym/ }).uncheck();
  await sheet(page).getByRole('button', { name: 'Replace contents of “Leg day”' }).click();
  await expect(toast(page)).toContainText('Replaced the contents of “Leg day”');
  await expect(sheet(page)).toContainText('0 Events · 1 Task');

  await sheet(page).getByRole('button', { name: 'Delete' }).click();
  await expect(sheet(page)).toContainText("Delete “Leg day”? Days you've added it to won't change.");
  await sheet(page).getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(sheet(page)).toContainText('No Routines yet');
});
