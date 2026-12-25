import { test, expect } from "@playwright/test";

function makeBoard(overrides: Record<string, unknown> = {}) {
  return {
    board: { revision: 1, title: "2026 年度榜单", year: 2026, settings: {} },
    events: [
      {
        id: "e1",
        title: "Test Live",
        project: "Proj",
        description: "",
        poster_asset_id: null,
        updated_at: "2026-05-01T00:00:00Z",
      },
    ],
    sessions: [
      {
        id: "s1",
        event_id: "e1",
        event_date: "2026-05-01",
        day_label: "Day 1",
        venue: "Hall",
        city: "Tokyo",
        country: "JP",
        performers: [],
        source_url: "",
        source_event_id: null,
        notes: "",
        setlist_text: "",
      },
    ],
    tiers: [{ id: "t1", label: "S", color: "#ff99aa" }],
    entries: [{ id: "en1", event_id: "e1", tier_id: "t1", ids: ["s1"] }],
    media: [],
    suggestions: [],
    ...overrides,
  };
}

test("非法视频链接不导致白屏，仍可编辑或删除", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const board = makeBoard({
    media: [
      {
        id: "m1",
        session_id: "s1",
        kind: "video",
        url: "https://example.com:99999/bad",
        provider: "other",
        title: "坏端口视频",
        notes: "",
        asset_id: "",
        category: "",
        position: 0,
      },
    ],
  });
  await page.route("**/api/v1/**", (route) => route.fulfill({ json: board }));
  await page.goto("/lives/e1");
  await expect(page.getByText("视频链接无效，请编辑或删除")).toBeVisible();
  await expect(page.getByRole("button", { name: "删除视频" })).toBeVisible();
  await expect(page.locator(".player a.original")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("YouTube 短链带尾部斜杠正常内嵌播放", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const board = makeBoard({
    media: [
      {
        id: "m1",
        session_id: "s1",
        kind: "video",
        url: "https://youtu.be/dQw4w9WgXcQ/",
        provider: "youtube",
        title: "YT 短链",
        notes: "",
        asset_id: "",
        category: "",
        position: 0,
      },
    ],
  });
  await page.route("**/api/v1/**", (route) => route.fulfill({ json: board }));
  await page.goto("/lives/e1");
  await expect(page.locator(".player iframe")).toHaveAttribute(
    "src",
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
  );
  expect(errors).toEqual([]);
});

test("渲染异常由 ErrorBoundary 兜底并可返回首页恢复", async ({ page }) => {
  const board = makeBoard({
    // Missing matching entry for session causes Details to throw on render.
    entries: [],
  });
  await page.route("**/api/v1/**", (route) => route.fulfill({ json: board }));
  await page.goto("/lives/e1");
  await expect(page.getByRole("alert")).toContainText("页面渲染出错");
  await page.getByRole("button", { name: "返回首页" }).click();
  await expect(page.getByText("我的年度现场")).toBeVisible();
});
