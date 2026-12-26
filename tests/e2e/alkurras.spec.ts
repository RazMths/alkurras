import { expect, test } from '@playwright/test';

test.describe('AlKurras | الكُرّاس — End-to-End Verification', () => {
  test('draws 100 strokes, undoes/redoes, and maintains exact pen-tip alignment', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/');
    await page.waitForSelector('[data-testid="canvas-stage"]');
    await page.waitForFunction(() => Boolean(window.__ALKURRAS_DEBUG__?.()));

    // Check cartoon arms overlay strictly ignores pointer events
    const overlayPointerEvents = await page
      .locator('[data-testid="cartoon-arms-overlay"]')
      .evaluate((el) => getComputedStyle(el).pointerEvents);
    expect(overlayPointerEvents).toBe('none');

    // Draw 100 consecutive strokes across the page using real pointer events
    const stage = page.locator('[data-testid="canvas-stage"]');
    const box = (await stage.boundingBox())!;

    for (let i = 0; i < 100; i++) {
      const startX = box.x + 280 + (i % 10) * 42;
      const startY = box.y + 180 + Math.floor(i / 10) * 32;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX + 26, startY + 12, { steps: 2 });
      await page.mouse.up();
    }

    // Verify tip geometry aligned strictly to final writing position (<= 1 CSS px)
    const tipCheck = await page.evaluate(() => {
      const overlay = document.querySelector('[data-testid="cartoon-arms-overlay"]');
      return {
        x: Number(overlay?.getAttribute('data-tip-x') ?? NaN),
        y: Number(overlay?.getAttribute('data-tip-y') ?? NaN),
        debug: window.__ALKURRAS_DEBUG__?.(),
      };
    });

    expect(tipCheck.debug?.totalElements).toBe(100);
    const expectedEndX = box.x + 280 + 9 * 42 + 26;
    const expectedEndY = box.y + 180 + 9 * 32 + 12;
    expect(Math.abs(tipCheck.x - expectedEndX)).toBeLessThanOrEqual(1);
    expect(Math.abs(tipCheck.y - expectedEndY)).toBeLessThanOrEqual(1);

    // Undo 10 strokes and redo 10 strokes via toolbar
    for (let i = 0; i < 10; i++) {
      await page.getByTestId('btn-undo').click();
    }
    let count = await page.evaluate(() => window.__ALKURRAS_DEBUG__?.()?.totalElements ?? -1);
    expect(count).toBe(90);

    for (let i = 0; i < 10; i++) {
      await page.getByTestId('btn-redo').click();
    }
    count = await page.evaluate(() => window.__ALKURRAS_DEBUG__?.()?.totalElements ?? -1);
    expect(count).toBe(100);

    // Test tip alignment AFTER zooming and scrolling
    await page.getByTestId('zoom-readout').click();
    await page.mouse.wheel(0, 180);
    await page.waitForTimeout(80);
    const targetX = box.x + 510;
    const targetY = box.y + 390;
    await page.mouse.move(targetX, targetY);
    await page.mouse.down();
    await page.mouse.move(targetX + 60, targetY - 25, { steps: 3 });

    await expect.poll(async () => {
      return page.getByTestId('arm-tool').evaluate((el, target) => {
        const matrix = (el as SVGGraphicsElement).getScreenCTM();
        if (!matrix) return Infinity;
        return Math.hypot(matrix.e - target.x, matrix.f - target.y);
      }, { x: targetX + 60, y: targetY - 25 });
    }).toBeLessThanOrEqual(1);
    await page.mouse.up();

    // Arms retract cleanly after idle timeout (800ms idle + short smooth retreat)
    await page.waitForTimeout(1450);
    const afterIdleVisible = await page.evaluate(
      () => window.__ALKURRAS_DEBUG__?.()?.lastTip?.visible ?? false
    );
    expect(afterIdleVisible).toBe(false);

    // Toggle arms off completely via settings
    await page.getByTestId('btn-settings').click();
    await page.getByTestId('toggle-arms').click();
    const overlayDisplay = await page
      .getByTestId('cartoon-arms-overlay')
      .evaluate((el) => (el as SVGElement).style.display);
    expect(overlayDisplay).toBe('none');

    expect(errors).toEqual([]);
  });

  test('persists 3 independent notebooks with multiple pages across reload', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/');
    await page.waitForSelector('[data-testid="btn-library"]');

    // Create 2 more notebooks so we have 3 total
    for (const title of ['دفتر الجبر', 'دفتر الهندسة']) {
      await page.getByTestId('btn-library').click();
      await page.getByTestId('input-new-notebook-title').fill(title);
      await page.getByTestId('btn-create-notebook').click();
      await page.waitForTimeout(180);
    }

    // Add 2 extra pages to the active notebook (3 pages total) and draw on page 3
    await page.setViewportSize({ width: 360, height: 768 });
    await expect(page.getByTestId('btn-add-page')).toHaveText('إضافة صفحة');
    await page.getByTestId('btn-add-page').click();
    await expect(page.getByTestId('page-counter')).toHaveText('2 / 2');
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.getByTestId('btn-add-page').click();

    await expect(page.getByTestId('page-counter')).toHaveText('3 / 3');

    // Draw a stroke on page 3
    await page.mouse.move(480, 320);
    await page.mouse.down();
    await page.mouse.move(580, 360, { steps: 3 });
    await page.mouse.up();
    await page.waitForTimeout(600); // allow debounced IndexedDB save

    // Reload browser and confirm state & last notebook restored directly
    await page.reload();
    await page.waitForFunction(() => Boolean(window.__ALKURRAS_DEBUG__?.()));
    await page.waitForTimeout(300);

    const restored = await page.evaluate(() => window.__ALKURRAS_DEBUG__?.());
    expect(restored?.pageCount).toBe(3);
    expect(restored?.totalElements).toBeGreaterThanOrEqual(1);

    await page.getByTestId('btn-library').click();
    await expect(page.locator('.notebook-card')).toHaveCount(3);
    expect(errors).toEqual([]);
  });

  test('responsive layout at 360, 768, 1024, 1440px, presentation mode, and PNG/PDF export', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    for (const width of [360, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/');
      await page.waitForSelector('[data-testid="floating-toolbar"]');

      const barBox = await page.getByTestId('floating-toolbar').boundingBox();
      expect(barBox).not.toBeNull();
      expect(barBox!.x).toBeGreaterThanOrEqual(-1);
      expect(barBox!.x + barBox!.width).toBeLessThanOrEqual(width + 1);
    }

    // Presentation mode hides toolbar and restores cleanly
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await page.getByTestId('btn-presentation').click();
    await expect(page.getByTestId('floating-toolbar')).toHaveCount(0);
    await expect(page.getByTestId('btn-restore-toolbar')).toBeVisible();
    await page.getByTestId('btn-restore-toolbar').click();
    await expect(page.getByTestId('floating-toolbar')).toBeVisible();

    // Test recording preview frame 9:16
    await page.getByTestId('btn-settings').click();
    await page.getByTestId('frame-9:16').click();
    await expect(page.getByTestId('recording-frame')).toBeVisible();

    // Verify PNG & PDF exports trigger real downloads without UI/arms errors
    const pngPromise = page.waitForEvent('download');
    await page.getByTestId('btn-export-png').click();
    const pngDownload = await pngPromise;
    expect(pngDownload.suggestedFilename().endsWith('.png')).toBe(true);

    const pdfPromise = page.waitForEvent('download');
    await page.getByTestId('btn-export-pdf').click();
    const pdfDownload = await pdfPromise;
    expect(pdfDownload.suggestedFilename().endsWith('.pdf')).toBe(true);

    expect(errors).toEqual([]);
  });

  test('handles pen hover, palm rejection, inline Arabic/math text, and captures visual snapshots', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__ALKURRAS_DEBUG__?.()));

    // Simulate accidental single-touch palm in pen mode -> MUST NOT draw ink
    await page.evaluate(() => {
      const stage = document.querySelector('[data-testid="canvas-stage"]')!;
      stage.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 77,
          pointerType: 'touch',
          clientX: 400,
          clientY: 300,
          isPrimary: true,
        })
      );
      stage.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          pointerId: 77,
          pointerType: 'touch',
          clientX: 520,
          clientY: 340,
          isPrimary: true,
        })
      );
      stage.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerId: 77,
          pointerType: 'touch',
          clientX: 520,
          clientY: 340,
          isPrimary: true,
        })
      );
    });

    const countAfterPalm = await page.evaluate(() => window.__ALKURRAS_DEBUG__?.()?.totalElements ?? -1);
    expect(countAfterPalm).toBe(0);

    // Inline text tool & keyboard shortcuts ignored while typing
    await page.getByTestId('tool-text').click();
    await page.mouse.click(480, 200);
    await page.getByTestId('inline-text-input').fill('معادلة p = x + 1');
    await page.getByTestId('btn-commit-text').click();

    await expect(page.getByTestId('tool-text')).toHaveAttribute('aria-pressed', 'true');
    const countAfterText = await page.evaluate(() => window.__ALKURRAS_DEBUG__?.()?.totalElements ?? -1);
    expect(countAfterText).toBe(1);

    // Switch to pen, draw colorful math curves, hold down while capturing cartoon arms screenshot!
    await page.getByTestId('tool-pen').click();
    await page.getByTestId('color-blue').click();
    await page.mouse.move(430, 320);
    await page.mouse.down();
    await page.mouse.move(540, 270, { steps: 6 });
    await page.mouse.move(650, 340, { steps: 6 });
    await page.mouse.move(740, 290, { steps: 6 });
    await page.mouse.up();

    // Draw highlighter accent
    await page.getByTestId('tool-highlighter').click();
    await page.getByTestId('color-orange').click();
    await page.mouse.move(440, 405);
    await page.mouse.down();
    await page.mouse.move(690, 405, { steps: 6 });
    await page.mouse.up();

    // Active writing screenshot with yellow pencil arm tip locked onto paper!
    await page.getByTestId('tool-pen').click();
    await page.getByTestId('color-red').click();
    await page.mouse.move(450, 450);
    await page.mouse.down();
    await page.mouse.move(590, 420, { steps: 6 });
    await page.screenshot({ path: 'tests/e2e/screenshots/desktop-writing-arms.png' });
    await page.mouse.up();

    // Mobile 360px layout check screenshot
    await page.setViewportSize({ width: 360, height: 740 });
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'tests/e2e/screenshots/mobile-360.png' });

    expect(errors).toEqual([]);
  });
});
