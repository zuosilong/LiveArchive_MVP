import { expect, test } from "@playwright/test";
test("Tier 右上评分、独立开关和详情编辑", async ({ page }) => {
  const sessions = [8, 10, 0, 9, 0].map((v, i) => ({
    id: String(i),
    event_id: i < 3 ? "e" : "f",
    event_date: "2026-01-0" + (i + 1),
    day_label: "Day " + (i + 1),
    rating: v
      ? { mode: "现地", values: [v, ...Array(9).fill(0)], comment: "" }
      : null,
  }));
  const data = {
    sessions,
    events: [
      { id: "e", title: "Live" },
      { id: "f", title: "Test" },
    ],
    entries: [
      { id: "a", event_id: "e", ids: ["0", "1", "2"] },
      { id: "b", event_id: "f", ids: ["3"] },
      { id: "c", event_id: "f", ids: ["4"] },
    ],
    board: { year: 2026, title: "Test", settings: {}, revision: 1 },
    media: [],
    tiers: [],
    suggestions: [],
  };
  await page.route("**/api/v1/**", async (r) => {
    const req = r.request();
    if (req.method() === "POST") {
      const a = req.postDataJSON();
      if (req.url().endsWith("/settings"))
        data.board.settings = JSON.parse(a.settings);
      else if (req.url().endsWith("/rate"))
        sessions[Number(a.SessionID)].rating = a.rating;
      return r.fulfill({ json: { ok: true } });
    }
    return r.fulfill({ json: data });
  });
  await page.goto("/tier");
  const badges = page.locator(".board .tier-score");
  await expect(badges).toHaveText(["均 9.00", "★ 9.00"]);
  const toggle = page.getByLabel("综合评分", { exact: true });
  await toggle.uncheck();
  await expect(badges).toHaveCount(0);
  await expect(toggle).toBeEnabled();
  await page.reload();
  await expect(toggle).not.toBeChecked();
  await expect(page.locator(".board .card span")).toHaveCount(3);
  await toggle.check();
  await expect(badges).toHaveCount(2);
  await page.locator(".board .drag").nth(1).dblclick();
  await page.getByRole("button", { name: /修改评分/ }).click();
  await page.getByRole("button", { name: "演出编排 7", exact: true }).click();
  await page.getByRole("button", { name: "保存评分" }).click();
  await expect(badges.last()).toHaveText("★ 7.00");
  await page.goto("/lives/f?session=4");
  await page.locator(".rate-link").click();
  await expect(page.getByRole("button", { name: "保存评分" })).toBeDisabled();
});
