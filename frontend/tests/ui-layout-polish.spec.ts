import { test, expect } from "@playwright/test";

// 1x1 PNG
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function makeBoard() {
  return {
    board: {
      revision: 1,
      title: "2026 年度榜单",
      year: 2026,
      settings: { info: true, day: true },
    },
    events: [
      {
        id: "e1",
        title: "With Poster Live",
        project: "",
        description: "",
        poster_asset_id: "p1",
        updated_at: "2026-05-01T00:00:00Z",
      },
      {
        id: "e2",
        title: "Blank Poster Live",
        project: "",
        description: "",
        poster_asset_id: null,
        updated_at: "2026-05-10T00:00:00Z",
      },
    ],
    sessions: [
      {
        id: "s1",
        event_id: "e1",
        event_date: "2026-05-01",
        day_label: "Day 1",
        venue: "Budokan",
        city: "Tokyo",
        country: "JP",
        performers: [],
        source_url: "",
        source_event_id: null,
        notes: "",
        setlist_text: "",
      },
      {
        id: "s2",
        event_id: "e2",
        event_date: "2026-05-10",
        day_label: "",
        venue: "",
        city: "",
        country: "",
        performers: [],
        source_url: "",
        source_event_id: null,
        notes: "",
        setlist_text: "",
      },
    ],
    tiers: [
      { id: "t1", label: "夯", color: "#ff7f7f" },
      { id: "t2", label: "人上人", color: "#ffbf7f" },
      { id: "t3", label: "拉完了", color: "#7fbfff" },
    ],
    entries: [
      { id: "en1", event_id: "e1", tier_id: "t1", ids: ["s1"] },
      { id: "en2", event_id: "e2", tier_id: "t1", ids: ["s2"] },
    ],
    media: [],
    suggestions: [],
  };
}

test("海报墙与榜单有图/无图卡片 1:1 等高、空地点无双中点、首页 3 字等级不折行、Toast 不遮快捷栏", async ({
  page,
}) => {
  const state = makeBoard();
  await page.route("**/api/v1/**", (route) => {
    const url = route.request().url();
    if (url.includes("/assets/p1"))
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: TINY_PNG,
      });
    if (url.endsWith("/order")) {
      state.board.revision += 1;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: state });
  });

  // 1. 首页 3 字等级名（人上人 / 拉完了）单行不折孤字
  await page.goto("/");
  for (const label of ["人上人", "拉完了"]) {
    const badge = page.locator(".bar b", { hasText: label });
    await expect(badge).toBeVisible();
    const box = (await badge.boundingBox())!;
    expect(box.height).toBeLessThan(34);
  }

  // 2. /lives 海报墙有图与无图卡片 1:1 统一高度，空城市/场馆无双中点
  await page.goto("/lives");
  const wallPosters = page.locator(".wall .poster");
  await expect(wallPosters).toHaveCount(2);
  const p0 = (await wallPosters.nth(0).boundingBox())!;
  const p1 = (await wallPosters.nth(1).boundingBox())!;
  expect(Math.abs(p0.height - p1.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(p1.width - p1.height)).toBeLessThanOrEqual(1);

  const blankTileMeta = page
    .locator(".tile", { hasText: "Blank Poster Live" })
    .locator("small");
  await expect(blankTileMeta).toHaveText("05-10 · 1 场");

  // 3. /tier 有图与无图卡片 1:1 统一高度，且 Toast 不遮挡底部 .quick 快捷栏
  await page.goto("/tier");
  const tierPosters = page.locator(".board .card .poster");
  await expect(tierPosters).toHaveCount(2);
  const t0 = (await tierPosters.nth(0).boundingBox())!;
  const t1 = (await tierPosters.nth(1).boundingBox())!;
  expect(Math.abs(t0.height - t1.height)).toBeLessThanOrEqual(1);

  await page.locator(".board .drag").nth(1).click();
  await expect(page.locator(".quick")).toBeVisible();
  await page.getByRole("button", { name: "前移" }).click();
  const toast = page.locator("output:popover-open");
  await expect(toast).toBeVisible();
  const toastBox = (await toast.boundingBox())!;
  const quickBox = (await page.locator(".quick").boundingBox())!;
  const overlaps =
    toastBox.x < quickBox.x + quickBox.width &&
    toastBox.x + toastBox.width > quickBox.x &&
    toastBox.y < quickBox.y + quickBox.height &&
    toastBox.y + toastBox.height > quickBox.y;
  expect(overlaps).toBe(false);
});
