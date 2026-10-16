import { test, expect } from '@playwright/test';

test.describe('Docking (P5)', () => {
  test('redock indinavir (MK1) into 1HSG - Hard Gate validation', async ({ page }, testInfo) => {
    test.setTimeout(180_000); // 3 minutes timeout for docking

    page.on('console', (msg) => {
      const txt = msg.text();
      if (txt.includes('error') || txt.includes('Error') || txt.includes('failed')) {
        console.log(`[browser console ${msg.type()}] ${txt.slice(0, 300)}`);
      }
    });
    page.on('pageerror', (err) => console.log(`[browser pageerror] ${err.message}`));

    // Navigate to standalone dock-dev route
    await page.goto('/dock-dev');

    // Verify page loaded
    await expect(page.locator('h2')).toContainText('Docking Dev Testbench');
    await expect(page.locator('.dock-panel')).toBeVisible();

    // Verify the Vina score label is in the component
    // (Note will be visible once docking finishes or in results)

    const isPhone = testInfo.project.name.startsWith('phone');

    if (isPhone) {
      // On phone, verify the phone warning is shown
      await expect(page.locator('.dock-alert-warning')).toContainText(
        'Docking on a phone can take minutes and use a lot of battery.'
      );

      // Verify default profile on phone is Quick
      await expect(page.locator('#dock-profile-select .dock-toggle-btn.active')).toContainText('Quick');

      // Run Quick profile docking on phone via DockPanel UI
      const startBtn = page.getByRole('button', { name: 'Start Docking' });
      await expect(startBtn).toBeVisible();
      const t0 = Date.now();
      await startBtn.click();

      // Verify progress bar appears
      await expect(page.locator('.dock-progress-bar-fill')).toBeVisible({ timeout: 10_000 });

      // Wait for completion (Quick exhaustiveness 2)
      await expect(page.locator('.dock-results')).toBeVisible({ timeout: 90_000 });
      const phoneDuration = Date.now() - t0;
      console.log(`[PHONE TIMING] Profile: Quick (exh 2), Timing: ${(phoneDuration / 1000).toFixed(1)}s`);

      // Verify note in UI
      await expect(page.locator('.dock-note')).toContainText(
        'Vina score: an estimate, not a measured binding constant.'
      );
    } else {
      // Desktop: Run Standard Profile Redock Hard Gate
      const t0 = Date.now();
      await page.click('#btn-run-gate');

      // Verify progress bar appears and UI never freezes
      await expect(page.locator('#gate-status-banner')).toContainText(/Docking|Preparing/);

      // Wait for completion (Standard exhaustiveness 8)
      await expect(page.locator('#gate-status-banner')).toContainText(/Redock Gate: (PASS|FAIL)/, {
        timeout: 150_000,
      });

      const laptopDuration = Date.now() - t0;
      const result = await page.evaluate(() => window.__dockGateResult);

      console.log(
        `[LAPTOP REDOCK GATE] Result: ${result?.status}, Top Pose RMSD: ${result?.rmsd} Å (Gate ≤ 2.5 Å), Affinity: ${result?.affinity} kcal/mol, Timing: ${(laptopDuration / 1000).toFixed(1)}s (Engine: ${(result?.durationMs ?? 0) / 1000}s)`
      );

      // HARD GATE ASSERTION: Top pose RMSD ≤ 2.5 Å
      expect(result?.status).toBe('PASS');
      expect(result?.rmsd).toBeLessThanOrEqual(2.5);

      // Verify results in UI
      await expect(page.locator('.dock-note')).toContainText(
        'Vina score: an estimate, not a measured binding constant.'
      );

      // Test "Show entry (illustration)"
      const entryBtn = page.locator('.dock-entry-controls button');
      await expect(entryBtn).toBeVisible();

      // Click entry illustration (never autoplays)
      await entryBtn.click();

      // Check on-screen permanent label
      const banner = page.locator('.dock-illustration-banner');
      await expect(banner).toBeVisible();
      await expect(banner).toContainText(
        'Illustration, not a simulation of how the drug binds'
      );
    }
  });

  test('UI cancel stops docking cleanly', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/dock-dev');
    const startBtn = page.getByRole('button', { name: 'Start Docking' });
    await expect(startBtn).toBeVisible();

    // Start docking from DockPanel UI
    await startBtn.click();

    // Cancel button should appear
    const cancelBtn = page.locator('.dock-btn-danger');
    await expect(cancelBtn).toBeVisible({ timeout: 10_000 });

    // Click Cancel
    await cancelBtn.click();

    // Verify cancel button disappears and start button returns
    await expect(cancelBtn).toHaveCount(0);
    await expect(startBtn).toBeVisible({ timeout: 5_000 });
  });
});
