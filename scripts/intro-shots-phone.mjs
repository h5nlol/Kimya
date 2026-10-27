// Phone (375x812, touch) flow for scripts/intro-shots.mjs: one snap() per tutorial page, in page order.
export async function flow({ page, snap, paste, wait, BASE, ASPIRIN, INDINAVIR, VANILLIN, only }) {
  await page.goto(BASE);
  await page.waitForSelector('svg[data-canvas]');
  await wait(2500); // RDKit
  const bar = page.locator('.phone-toolbar');
  const tool = (label) => bar.locator(`[aria-label="${label}"]`);
  const el = (sym) => bar.getByRole('button', { name: `Element ${sym}`, exact: true });
  const bottom = [0, 312]; // lower part of the screen: canvas, sheet, toolbar
  const maxPage = Math.max(...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].filter(only));
  const openMenu = async (menu, item) => {
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.locator('.drawer .acc-head', { hasText: new RegExp(`^${menu}$`) }).click();
    if (item) await page.locator('.drawer').getByRole('menuitem', { name: item }).click();
  };

  // 01 Draw: tap + drag chain, O at the end, tap the bond (single -> double)
  const y0 = 500;
  const pts = [[60, y0], [105, y0 - 25], [150, y0], [195, y0 - 25], [240, y0]];
  await tool('Draw Normal').click();
  await page.mouse.click(...pts[0]);
  for (let i = 1; i < pts.length; i++) {
    await page.mouse.move(...pts[i - 1]);
    await page.mouse.down();
    await page.mouse.move(...pts[i], { steps: 6 });
    await page.mouse.up();
  }
  await el('O').click();
  await page.mouse.click(...pts[4]);
  await el('C').click();
  await page.mouse.click((pts[3][0] + pts[4][0]) / 2, (pts[3][1] + pts[4][1]) / 2);
  await bar.evaluate((e) => { e.scrollLeft = 0; });
  await wait(300);
  await snap(1, bottom, [tool('Draw Normal')]);

  // 02 Rings
  const benzene = bar.getByRole('button', { name: 'Benzene' }).first();
  await benzene.scrollIntoViewIfNeeded();
  await benzene.click();
  await page.mouse.click(250, 380);
  await wait(300);
  await snap(2, bottom, [benzene]);

  // 03 Select: box-select the chain
  await bar.evaluate((e) => { e.scrollLeft = 0; });
  await tool('Select/Move').click();
  await page.mouse.move(25, y0 - 70);
  await page.mouse.down();
  await page.mouse.move(280, y0 + 40, { steps: 8 });
  await page.mouse.up();
  await page.mouse.move(187, 30);
  await snap(3, bottom, [tool('Select/Move')]);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await wait(300);

  // 04 Import Structure from the drawer
  await openMenu('File', 'Import Structure…');
  const area = page.getByRole('dialog').locator('textarea');
  await area.fill('aspirin');
  await page.getByRole('dialog').locator('.imp-row').filter({ hasText: 'CID' }).waitFor({ timeout: 30_000 });
  await snap(4, [0, 0], [area]);
  await page.getByRole('dialog').getByRole('button', { name: 'Insert' }).click();
  await wait(800);
  await page.keyboard.press('Escape');

  // 05 Properties: peek row -> half sheet
  await page.getByText('g/mol').first().click();
  await wait(600);
  await snap(5, bottom, [page.locator('.prop-top')]);

  // 06 ADME, trusted server analysis (sheet raised to 90%)
  await page.getByRole('tab', { name: 'ADME' }).click();
  if (only(6)) {
    await page.locator('.sheet-head').focus();
    await page.keyboard.press('ArrowUp');
    await wait(400);
    await page.getByRole('button', { name: 'Trusted analysis (server)' }).click();
    await page.getByTestId('adme-server').waitFor({ timeout: 90_000 });
    const aerr = page.locator('.aerr').first();
    await aerr.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await wait(500);
    await snap(6, [0, 312], [aerr]);
  }

  // 07 Targets
  await page.getByRole('tab', { name: 'Targets' }).click();
  if (only(7)) {
    await page.getByRole('button', { name: 'Predict targets' }).click();
    await page.locator('.tg-domain').waitFor({ timeout: 150_000 });
    await page.locator('.tg-domain').evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await wait(600);
    await snap(7, [0, 312], [page.locator('.tg-domain')]);
  }
  if (maxPage < 8) return;

  // 08 Smell: vanillin (vanilla), predicted by the real server
  await page.getByRole('tab', { name: 'Smell' }).click();
  if (only(8)) {
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await paste(page, VANILLIN);
    await wait(1200);
    await page.getByRole('button', { name: 'Predict smell' }).click();
    await page.getByTestId('smell-result').waitFor({ timeout: 90_000 });
    await wait(600);
    await snap(8, [0, 312], [page.locator('.sm-bars')]);
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await paste(page, ASPIRIN); // back to the structure the next pages use
    await wait(1200);
  }
  if (maxPage < 9) return;

  // 09 3D view
  await page.getByRole('tab', { name: 'Properties' }).click();
  await page.locator('.sheet-head').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await bar.getByRole('button', { name: '3D Optimization' }).scrollIntoViewIfNeeded();
  await bar.getByRole('button', { name: '3D Optimization' }).click();
  await wait(5000);
  await snap(9, [0, 150]);
  if (maxPage < 10) return;

  // 10 Protein
  await page.getByRole('button', { name: 'Close 3D Viewer' }).click();
  await page.locator('svg[data-canvas]').first().click({ position: { x: 300, y: 300 } });
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await paste(page, INDINAVIR);
  await wait(1200);
  await bar.getByRole('button', { name: '3D Optimization' }).click();
  await page.getByRole('tab', { name: 'Protein' }).click();
  const box = page.getByLabel('Search the PDB');
  await box.fill('1HSG');
  await box.press('Enter');
  const row = page.locator('.prot-row', { hasText: '1HSG' }).first();
  await row.waitFor({ timeout: 60_000 });
  await row.click();
  await page.locator('.prot-cur').filter({ hasText: '1HSG' }).waitFor({ timeout: 90_000 });
  await wait(5000);
  await page.getByRole('button', { name: 'Sequence', exact: true }).click();
  const site = page.getByRole('button', { name: /Binding site/ });
  await site.scrollIntoViewIfNeeded();
  await site.click();
  await wait(3500);
  await snap(10, [0, 140]);
  if (maxPage < 11) return;
  // 11 Docking: Dock, GNINA, Start docking, poses
  const dock = page.getByRole('button', { name: 'Dock', exact: true });
  await dock.scrollIntoViewIfNeeded();
  await dock.click();
  const gnina = page.getByRole('button', { name: /Server: GNINA/ });
  await gnina.waitFor({ timeout: 60_000 });
  if ((await gnina.getAttribute('aria-pressed')) !== 'true') await gnina.click();
  await wait(500);
  await page.getByRole('button', { name: 'Start docking' }).click();
  await page.locator('.dock-results').waitFor({ timeout: 420_000 });
  await wait(2500);
  await page.locator('.dock-results').evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await wait(800);
  await snap(11, [0, 170], [page.locator('.dock-table tbody tr').first()]);
  if (maxPage < 12) return;

  // 12 Text, pictures, pen
  await page.getByRole('button', { name: 'Close 3D Viewer' }).click();
  await wait(500);
  await page.locator('svg[data-canvas]').first().click({ position: { x: 300, y: 300 } });
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await paste(page, ASPIRIN);
  await wait(1200);
  await bar.evaluate((e) => { e.scrollLeft = 0; });
  await tool('Text').click();
  await page.mouse.click(110, 515);
  await page.keyboard.type('Aspirin');
  await page.keyboard.press('Escape');
  await tool('Pen').click();
  await page.mouse.move(100, 570);
  await page.mouse.down();
  for (let i = 0; i <= 22; i++) await page.mouse.move(100 + i * 8, 570 + Math.sin(i / 2.2) * 5);
  await page.mouse.up();
  await page.mouse.move(187, 30);
  await snap(12, bottom, [tool('Text'), tool('Pen'), tool('Eraser')]);

  // 13 Save / Open / Export from the drawer
  await tool('Select/Move').click();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.locator('.drawer .acc-head', { hasText: /^File$/ }).click();
  const exp = page.locator('.drawer').getByRole('menuitem', { name: 'Export', exact: true });
  await exp.click();
  await wait(300);
  await snap(13, [0, 290], [exp, page.locator('.drawer').getByRole('menuitem', { name: /(.svg)/ })]);
}
