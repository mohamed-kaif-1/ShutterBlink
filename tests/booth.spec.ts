import { expect, test } from '@playwright/test';

const VIEWPORTS = [
  { name: 'desktop-1440x900', width: 1440, height: 900 },
  { name: 'laptop-1280x720', width: 1280, height: 720 },
  { name: 'tablet-768x1024', width: 768, height: 1024 },
] as const;

for (const vp of VIEWPORTS) {
  test(`renders arena, heading, and clean-room footer at ${vp.name} with zero console/page errors`, async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');

    await expect(
      page.getByRole('heading', { name: 'SHUTTERBLINK' }).first(),
    ).toBeVisible();

    const canvas = page.locator('canvas[aria-label="SHUTTERBLINK tactical duel arena"]');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.width ?? 0).toBeGreaterThan(200);
    expect(box?.height ?? 0).toBeGreaterThan(150);

    await expect(page.locator('footer')).toContainText('not endorsed by Riot Games');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
}

test('updates ?board TV leaderboard live via BroadcastChannel without reloading', async ({
  context,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  const kioskPage = await context.newPage();
  const boardPage = await context.newPage();

  for (const p of [kioskPage, boardPage]) {
    p.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    p.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
  }

  await kioskPage.goto('/');
  await boardPage.goto('/?board');

  await expect(
    boardPage.getByRole('heading', { name: /SHUTTERBLINK \/\/ LIVE BOOTH BOARD/i }),
  ).toBeVisible();

  await kioskPage.evaluate(() => {
    const channel = new BroadcastChannel('shutterblink_booth_v1');
    const now = Date.now();
    channel.postMessage({
      type: 'MATCH_COMPLETE',
      winner: 'PLAYWRIGHT PRO',
      reactionMs: 162,
      baitStreak: 2,
      vsPro: true,
      winnerSide: 'CROWD',
      timestamp: now,
      stats: {
        leaderboard: [
          {
            id: `pw-${now}`,
            tag: 'PLAYWRIGHT PRO',
            fastestMs: 162,
            baitStreak: 2,
            vsProWon: true,
            timestamp: now,
          },
        ],
        proWins: 0,
        crowdWins: 1,
        muted: false,
        liveProProfile: null,
      },
    });
    channel.close();
  });

  await expect(boardPage.getByText('PLAYWRIGHT PRO').first()).toBeVisible({
    timeout: 5000,
  });
  await expect(boardPage.getByText('162ms').first()).toBeVisible({
    timeout: 5000,
  });

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('survives blocked localStorage (SecurityError) and enters ACTIVE match cleanly', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
  });

  await page.goto('/');

  const startButton = page.getByRole('button', { name: /PLAY 2P DUEL/i });
  await expect(startButton).toBeVisible();
  await startButton.click();

  // Title overlay closes and match enters ACTIVE phase with enabled touch controls
  await expect(startButton).toBeHidden();
  await expect(page.getByRole('button', { name: /FIRE/i })).toBeEnabled();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
