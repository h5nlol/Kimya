// Desktop (1440x900) flow for scripts/intro-shots.mjs: one snap() per tutorial page, in page order.
export async function flow({ page, snap, paste, wait, BASE, ASPIRIN, INDINAVIR, VANILLIN, only }) {
  await page.goto(BASE);
  await page.waitForSelector('svg[data-canvas]');
  await wait(2500); // RDKit
  const tool = (label) => page.locator(`.toolbar [aria-label="${label}"]`);
  const el = (sym) => page.locator('.atomsbar').getByRole('button', { name: `Element ${sym}`, exact: true });
  const cv = await page.locator('svg[data-canvas]').first().boundingBox();
  const cx = cv.x + cv.width / 2, cy = cv.y + cv.height / 2;
  const park = () => page.mouse.move(1300, 700); // out of the canvas: no tool ghost in the shot
  const maxPage = Math.max(...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].filter(only));

  // 01 Draw: a short chain with a carbonyl oxygen, drawn with the mouse
  const pts = [[-90, -40], [-45, -65], [0, -40], [45, -65], [90, -40]].map(([dx, dy]) => [cx + dx - 120, cy + dy - 60]);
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
  await page.mouse.click((pts[3][0] + pts[4][0]) / 2, (pts[3][1] + pts[4][1]) / 2); // bond order 1 -> 2
  await park();
  await snap(1, [0, 33], [tool('Draw Normal')]);

  // 02 Rings: benzene from the toolbar, placed low on the canvas
  const benzene = page.locator('.toolbar').getByRole('button', { name: 'Benzene' });
  await benzene.first().click();
  await page.mouse.click(cx - 120, cy + 150);
  await park();
  await snap(2, [0, 420], [benzene]);

  // 03 Select / move: box-select the chain
  await tool('Select/Move').click();
  await page.mouse.move(pts[0][0] - 60, pts[0][1] - 60);
  await page.mouse.down();
  await page.mouse.move(pts[4][0] + 60, pts[4][1] + 60, { steps: 8 });
  await page.mouse.up();
  await snap(3, [0, 33], [tool('Select/Move')]);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await wait(300);

  // 04 Import Structure: type a name, wait for the checked row
  await page.keyboard.press('Control+Shift+I');
  const area = page.getByRole('dialog').locator('textarea');
  await area.fill('aspirin');
  await page.getByRole('dialog').locator('.imp-row').filter({ hasText: 'CID' }).waitFor({ timeout: 30_000 });
  await snap(4, [240, 210], [area]);
  await page.getByRole('dialog').getByRole('button', { name: 'Insert' }).click();
  await wait(800);

  // 05 Properties (Space+drag pans the molecule clear of the panel crop)
  await page.keyboard.press('Escape');
  await page.keyboard.down('Space');
  await page.mouse.move(cx - 200, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 80, cy, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  await park();
  await snap(5, [480, 44], [page.locator('.prop-top')]);

  // 06 ADME with the trusted server analysis
  await page.getByRole('tab', { name: 'ADME' }).click();
  if (only(6)) {
    await page.getByRole('button', { name: 'Trusted analysis (server)' }).click();
    await page.getByTestId('adme-server').waitFor({ timeout: 90_000 });
    await wait(500);
    const aerr = page.locator('.aerr').first();
    await aerr.evaluate((e) => e.scrollIntoView({ block: 'center' })); // the in-browser estimate shows the expected-error labels
    await wait(500);
    await snap(6, [480, 44], [aerr]);
  }

  // 07 Targets
  await page.getByRole('tab', { name: 'Targets' }).click();
  if (only(7)) {
    await page.getByRole('button', { name: 'Predict targets' }).click();
    await page.locator('.tg-domain').waitFor({ timeout: 150_000 });
    await wait(600);
    await snap(7, [480, 44], [page.locator('.tg-domain')]);
  }

  // 08 Smell: vanillin (vanilla), predicted by the real server
  await page.getByRole('tab', { name: 'Smell' }).click();
  if (only(8)) {
    await page.locator('svg[data-canvas]').first().click({ position: { x: 300, y: 300 } });
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await paste(page, VANILLIN);
    await wait(1200);
    await park();
    await page.getByRole('button', { name: 'Predict smell' }).click();
    await page.getByTestId('smell-result').waitFor({ timeout: 90_000 });
    await wait(600);
    await snap(8, [200, 33, 1240, 620], [page.locator('.sm-bars')]); // wide crop: the molecule and the panel together
    await page.locator('svg[data-canvas]').first().click({ position: { x: 300, y: 300 } });
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await paste(page, ASPIRIN); // back to the structure the next pages use
    await wait(1200);
  }
  if (maxPage < 9) return;

  // 09 3D view
  await page.getByRole('tab', { name: 'Properties' }).click();
  await page.keyboard.press('Control+Shift+3');
  await wait(5000);
  await snap(9, [340, 120, 1100, 550]);
  if (maxPage < 10) return;

  // 10 Protein: indinavir on the canvas, 1HSG in the Protein tab
  await page.getByRole('button', { name: 'Close 3D Viewer' }).click();
  await page.locator('svg[data-canvas]').first().click({ position: { x: 300, y: 300 } });
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await paste(page, INDINAVIR);
  await wait(1200);
  await page.keyboard.press('Control+Shift+3');
  await page.getByRole('tab', { name: 'Protein' }).click();
  const box = page.getByLabel('Search the PDB');
  await box.fill('1HSG');
  await box.press('Enter');
  const row = page.locator('.prot-row', { hasText: '1HSG' }).first();
  await row.waitFor({ timeout: 60_000 });
  await row.click();
  await page.locator('.prot-cur').filter({ hasText: '1HSG' }).waitFor({ timeout: 90_000 });
  await page.locator('.msp-sequence').waitFor({ timeout: 60_000 }).catch(() => {});
  await wait(4000);
  const maxi = page.getByRole('button', { name: 'Maximize 3D pane' });
  if (await maxi.isVisible()) await maxi.click(); // the Protein tab usually opens maximized already
  await page.getByRole('button', { name: 'Sequence', exact: true }).click(); // hide the sequence strip: more room for the structure
  const site = page.getByRole('button', { name: /Binding site/ });
  await site.click();
  await wait(3500);
  await snap(10, [90, 50, 1100, 550], [site]);

  // 11 Docking: Dock panel, GNINA, Start docking, poses
  if (maxPage >= 10) {
    await page.getByRole('button', { name: 'Dock', exact: true }).click();
    const gnina = page.getByRole('button', { name: /Server: GNINA/ });
    await gnina.waitFor({ timeout: 60_000 });
    if ((await gnina.getAttribute('aria-pressed')) !== 'true') await gnina.click();
    await page.getByRole('button', { name: 'Start docking' }).click();
    await page.locator('.dock-results').waitFor({ timeout: 420_000 });
    await wait(2500);
    await page.locator('.dock-results').evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await wait(800);
    await snap(11, [90, 50, 1100, 550], [page.locator('.dock-table')]);
  }
  if (maxPage < 12) return;

  // 12 Text, pictures, pen
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  if (await page.getByRole('button', { name: 'Close 3D Viewer' }).isVisible()) await page.getByRole('button', { name: 'Close 3D Viewer' }).click();
  await wait(500);
  await page.locator('svg[data-canvas]').first().click({ position: { x: 300, y: 300 } });
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await paste(page, ASPIRIN);
  await wait(1200);
  await page.keyboard.down('Space');
  await page.mouse.move(cx + 80, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 200, cy, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  await tool('Text').click();
  await page.mouse.click(cx - 60, cy - 250);
  await page.keyboard.type('Aspirin');
  await page.keyboard.press('Escape');
  await tool('Pen').click();
  await page.mouse.move(cx - 60, cy - 215);
  await page.mouse.down();
  for (let i = 0; i <= 24; i++) await page.mouse.move(cx - 60 + i * 6, cy - 215 + Math.sin(i / 2.2) * 4);
  await page.mouse.up();
  await park();
  await snap(12, [0, 150, 1000, 500], [tool('Text'), tool('Pen'), tool('Eraser')]);

  // 13 Save / Open / Export
  await tool('Select/Move').click();
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  const exp = page.getByRole('menuitem', { name: 'Export', exact: true });
  await exp.click();
  await wait(300);
  await snap(13, [0, 0], [exp, page.getByRole('menuitem', { name: /\(\.svg\)/ })]);
}
