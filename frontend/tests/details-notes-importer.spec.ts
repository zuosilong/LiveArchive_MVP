import { test, expect } from "@playwright/test";

test("编辑文字歌单时一并保留未保存的个人感想", async ({ page }) => {
  const session = {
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
    notes: "旧感想",
    setlist_text: "01. Song A",
  };
  const board = {
    board: { revision: 1, title: "2026", year: 2026, settings: {} },
    events: [
      {
        id: "e1",
        title: "Live",
        project: "",
        description: "",
        poster_asset_id: null,
        updated_at: "2026-05-01T00:00:00Z",
      },
    ],
    sessions: [session],
    tiers: [],
    entries: [{ id: "en1", event_id: "e1", tier_id: null, ids: ["s1"] }],
    media: [],
    suggestions: [],
  };
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    if (req.url().endsWith("/notes")) {
      const { notes, setlist_text } = req.postDataJSON();
      Object.assign(session, { notes, setlist_text });
      board.board.revision += 1;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: board });
  });

  await page.goto("/lives/e1");
  // 修改个人感想但不点「保存感想」，直接点「编辑歌单 -> 保存歌单」
  await page.locator("textarea[name=notes]").fill("未点击保存的新感想");
  await page.getByRole("button", { name: "编辑歌单" }).click();
  await page.locator("dialog textarea[name=setlist_text]").fill("01. Song B");
  await page.getByRole("button", { name: "保存歌单" }).click();

  await expect.poll(() => session.setlist_text).toBe("01. Song B");
  expect(session.notes).toBe("未点击保存的新感想");

  // 刷新后新感想仍在
  await page.reload();
  await expect(page.locator("textarea[name=notes]")).toHaveValue(
    "未点击保存的新感想",
  );
});

function notesBoard(notes: string) {
  return {
    board: { revision: 1, title: "2026", year: 2026, settings: {} },
    events: [
      {
        id: "e1",
        title: "Live",
        project: "",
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
        notes,
        setlist_text: "01. Song A",
      },
    ],
    tiers: [],
    entries: [{ id: "en1", event_id: "e1", tier_id: null, ids: ["s1"] }],
    media: [],
    suggestions: [],
  };
}

test("保存感想遇到 409 并刷新数据后保留本地草稿", async ({ page }) => {
  const board = notesBoard("旧感想");
  await page.route("**/api/v1/**", (route) => {
    if (route.request().url().endsWith("/notes")) {
      // 另一个标签页已改过同一条感想
      board.sessions[0].notes = "对方的感想";
      board.board.revision = 2;
      return route.fulfill({
        status: 409,
        json: { error: { message: "数据已更新，请重试" } },
      });
    }
    return route.fulfill({ json: board });
  });
  await page.goto("/lives/e1");
  const box = page.locator("textarea[name=notes]");
  await box.fill("我的草稿");
  const reloaded = page.waitForResponse((r) =>
    r.url().endsWith("/boards/2026"),
  );
  await page.getByRole("button", { name: "保存感想" }).click();
  await reloaded;
  await expect(page.getByText("数据已更新，请重试")).toBeVisible();
  await page.waitForTimeout(300);
  await expect(box).toHaveValue("我的草稿");
});

test("保存感想期间继续输入的内容不被回填覆盖，未改动时仍同步", async ({
  page,
}) => {
  const board = notesBoard("旧感想");
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    if (req.url().endsWith("/notes")) {
      await gate;
      board.sessions[0].notes = req.postDataJSON().notes;
      board.board.revision += 1;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: board });
  });
  await page.goto("/lives/e1");
  const box = page.locator("textarea[name=notes]");
  await box.fill("first");
  await page.getByRole("button", { name: "保存感想" }).click();
  await box.fill("first second");
  release();
  await expect(page.getByText("已保存")).toBeVisible();
  await page.waitForTimeout(300);
  await expect(box).toHaveValue("first second");

  // 草稿存下后不再是未保存状态，之后服务器的新内容应能同步进来
  await page.getByRole("button", { name: "保存感想" }).click();
  await expect.poll(() => board.sessions[0].notes).toBe("first second");
  await page.waitForTimeout(300);
  await page.route("**/api/v1/boards/2026/notes", (route) => {
    board.sessions[0].notes = "对方的感想";
    board.board.revision += 1;
    return route.fulfill({
      status: 409,
      json: { error: { message: "数据已更新，请重试" } },
    });
  });
  await page.getByRole("button", { name: "保存感想" }).click();
  await expect(box).toHaveValue("对方的感想");
});

test("导入器支持大写 .JSON 扩展名并对非对象 JSON 数组返回友好报错", async ({
  page,
}) => {
  const board = {
    board: { revision: 1, title: "2026", year: 2026, settings: {} },
    events: [],
    sessions: [],
    tiers: [],
    entries: [],
    media: [],
    suggestions: [],
  };
  await page.route("**/api/v1/**", (route) => route.fulfill({ json: board }));
  await page.goto("/lives");
  await page.getByRole("button", { name: "导入" }).click();
  const input = page.locator("dialog input[type=file]");

  // 大写 .JSON 正常走 JSON 解析
  await input.setInputFiles({
    name: "UPPERCASE.JSON",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify([{ title: "Upper Live", event_date: "2026-08-01" }]),
    ),
  });
  await expect(page.locator("dialog")).toContainText("JSON · 共 1 条");

  // 非对象数组 [null] / [[]] 显示友好中文提示，不暴露原生 TypeError
  for (const raw of ["[null]", "[[]]"]) {
    await input.setInputFiles({
      name: "BAD.JSON",
      mimeType: "application/json",
      buffer: Buffer.from(raw),
    });
    await expect(page.locator("dialog")).toContainText(
      "JSON 数组中的每一项必须是对象",
    );
    await expect(page.locator("dialog")).not.toContainText("TypeError");
  }
});
