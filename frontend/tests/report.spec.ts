import { test, expect } from "@playwright/test";
test("年度回顾、跨年歌单和场次跳转", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/v1/**", (r) => {
    const year = Number(r.request().url().split("/").pop());
    const sessions = [
      "01. Song I am.\n02. Other\n03. Other",
      "M1 Song I am. — Artist",
      "01. Canceled",
    ].map((setlist_text, i) => ({
      id: String(i),
      event_id: String(i),
      event_date: year + "-01-01",
      performers: ["Artist"],
      setlist_text,
    }));
    return r.fulfill({
      json: {
        board: { year, revision: 1, settings: {} },
        sessions,
        events: sessions.map((s) => ({
          id: s.id,
          title: s.id === "2" ? "【中止】X" : "Live " + s.id,
        })),
        entries: sessions.map((s) => ({
          ids: [s.id],
          event_id: s.id,
          id: s.id,
        })),
        tiers: [],
        media: [],
        suggestions: [],
      },
    });
  });
  await page.goto("/report");
  await expect(page.locator(".rec-stats b").first()).toHaveText("2");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.locator(".rec-cal .multi").click();
  await expect(page.locator("dialog .rec-live")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.getByText("歌单统计", { exact: true }).click();
  await expect(page.locator(".rec-stats b")).toHaveText(["2", "2", "3", "1"]);
  await page.getByLabel("年度", { exact: true }).selectOption("2025");
  await expect(page.locator(".rec h1")).toContainText("2025");
  await page.locator(".rec-diff summary").first().click();
  await expect(page.locator(".rec-diff>p")).toContainText("50%");
  await page.getByPlaceholder("搜索曲名").fill("song i am");
  await page.locator(".rec-rank").click();
  await page.locator("dialog .rec-live").last().click();
  await expect(page).toHaveURL(/lives\/1\?session=1/);
});
