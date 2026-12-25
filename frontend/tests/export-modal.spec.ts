import { test, expect } from "@playwright/test";

// 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function makeBoard(posterId: string) {
  return {
    board: { revision: 1, title: "2026 年度榜单", year: 2026, settings: {} },
    events: [
      {
        id: "e1",
        title: "Broken Poster Live",
        project: "",
        description: "",
        poster_asset_id: posterId,
        updated_at: "2026-05-01T00:00:00Z",
      },
    ],
    sessions: [
      {
        id: "s1",
        event_id: "e1",
        event_date: "2026-05-01",
        day_label: "Day 1",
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
    tiers: [{ id: "t1", label: "S", color: "#ff99aa" }],
    entries: [{ id: "en1", event_id: "e1", tier_id: "t1", ids: ["s1"] }],
    media: [],
    suggestions: [],
  };
}

test("PNG 导出图片加载失败时文字占位不篡改 React DOM 且不白屏", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const board = makeBoard("broken-img");
  await page.route("**/api/v1/**", (route) => {
    const url = route.request().url();
    if (url.includes("/assets/broken-img"))
      return route.fulfill({ status: 404, body: "not found" });
    if (url.endsWith("/settings")) return route.fulfill({ json: { ok: true } });
    return route.fulfill({ json: board });
  });
  await page.goto("/tier");
  await page.getByRole("button", { name: "导出 PNG" }).click();
  await expect(page.locator("dialog")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 12000 }),
    page.getByRole("button", { name: "下载 PNG" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("2026 年度榜单.png");
  await expect(page.locator("dialog")).toHaveCount(0);
  // 再次打开导出弹窗确认 React 树完好、无残留白屏错误
  await page.getByRole("button", { name: "导出 PNG" }).click();
  await expect(page.locator("dialog")).toBeVisible();
  expect(errors).toEqual([]);
});

test("导出进行中按 Esc 不锁死弹窗，完成后可再次打开与 Esc 关闭", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const board = makeBoard("ok-img");
  let releaseImg!: () => void;
  const imgGate = new Promise<void>((r) => {
    releaseImg = r;
  });
  let imgHits = 0;
  await page.route("**/api/v1/**", async (route) => {
    const url = route.request().url();
    if (url.includes("/assets/ok-img")) {
      imgHits += 1;
      // 放行主榜单首屏加载（第 1 次），挂起导出弹窗离屏海报（第 2 次）以稳定测试 busy 期间按 Esc
      if (imgHits >= 2) await imgGate;
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: TINY_PNG,
      });
    }
    if (url.endsWith("/settings")) {
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: board });
  });

  await page.goto("/tier");
  await page.getByRole("button", { name: "导出 PNG" }).click();
  await expect(page.locator("dialog")).toBeVisible();

  const downloadPromise = page.waitForEvent("download", { timeout: 12000 });
  await page.getByRole("button", { name: "下载 PNG" }).click();
  await expect(page.getByRole("button", { name: "生成中…" })).toBeDisabled();

  // 导出进行中连按 Esc：下载按钮禁用后焦点落到 body，且浏览器会强制放行连续的关闭请求。
  // 间隔按键、按键前不点弹窗，才能覆盖焦点不在弹窗内的情况
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(100);
    await page.keyboard.press("Escape");
  }
  await expect(page.locator("dialog")).toBeVisible();
  await expect(page.locator("dialog")).toHaveAttribute("open", "");

  releaseImg();
  await downloadPromise;
  await expect(page.locator("dialog")).toHaveCount(0);

  // 导出完成后仍可重新打开，空闲时按 Esc 正常关闭
  await page.getByRole("button", { name: "导出 PNG" }).click();
  await expect(page.locator("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});
