import { test, expect, type Locator, type Page } from "@playwright/test";

function createState() {
  return {
    board: {
      revision: 1,
      title: "2026 年度榜单",
      year: 2026,
      settings: { info: true, day: true },
    },
    events: [
      {
        id: "eA",
        title: "Alpha Live",
        project: "Keep",
        description: "",
        poster_asset_id: null,
        updated_at: "2026-05-01T00:00:00Z",
      },
      {
        id: "eB",
        title: "Beta Live",
        project: "Other",
        description: "",
        poster_asset_id: null,
        updated_at: "2026-05-02T00:00:00Z",
      },
      {
        id: "eC",
        title: "Gamma Live",
        project: "Keep",
        description: "",
        poster_asset_id: null,
        updated_at: "2026-05-03T00:00:00Z",
      },
    ],
    sessions: [
      {
        id: "sA",
        event_id: "eA",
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
      {
        id: "sB",
        event_id: "eB",
        event_date: "2026-05-02",
        day_label: "Day 2",
        venue: "",
        city: "",
        country: "",
        performers: [],
        source_url: "",
        source_event_id: null,
        notes: "",
        setlist_text: "",
      },
      {
        id: "sC",
        event_id: "eC",
        event_date: "2026-05-03",
        day_label: "Day 3",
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
    entries: [
      { id: "enA", event_id: "eA", tier_id: "t1", ids: ["sA"] },
      { id: "enB", event_id: "eB", tier_id: "t1", ids: ["sB"] },
      { id: "enC", event_id: "eC", tier_id: "t1", ids: ["sC"] },
    ],
    media: [],
    suggestions: [],
  };
}

async function mountMock(page: Page) {
  const state = createState();
  const orders: string[][] = [];
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const url = req.url();
    if (url.endsWith("/order")) {
      const { groups } = req.postDataJSON() as {
        groups: { tierId: string; entryIds: string[] }[];
      };
      const byId = new Map(state.entries.map((e) => [e.id, e]));
      state.entries = groups.flatMap((g) =>
        g.entryIds.map((id) => ({
          ...byId.get(id)!,
          tier_id: g.tierId || null,
        })),
      );
      orders.push(groups[0].entryIds);
      state.board.revision += 1;
      return route.fulfill({ json: { ok: true } });
    }
    if (url.endsWith("/remove")) {
      const { SessionID } = req.postDataJSON() as { SessionID: string };
      state.sessions = state.sessions.filter((s) => s.id !== SessionID);
      state.entries = state.entries.filter((e) => !e.ids.includes(SessionID));
      state.board.revision += 1;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: state });
  });
  return { state, orders };
}

async function dragCard(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!,
    b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 });
  await page.mouse.up();
}

test("同层从左向右拖拽插在目标卡片左侧（无 off-by-one 错位）", async ({
  page,
}) => {
  const { orders } = await mountMock(page);
  await page.goto("/tier");
  const top = page.locator(".board .tier").first().locator(".drag");
  await expect(top).toHaveCount(3);

  // [A, B, C] 拖 A 到 C 左侧插入线，应落为 [B, A, C]
  await dragCard(page, top.nth(0), top.nth(2));
  await expect.poll(() => orders.at(-1)).toEqual(["enB", "enA", "enC"]);
  await expect(top.nth(0)).toContainText("Beta Live");
  await expect(top.nth(1)).toContainText("Alpha Live");
  await expect(top.nth(2)).toContainText("Gamma Live");

  // [B, A, C] 拖 C 到 B 左侧，应落为 [C, B, A]
  await dragCard(page, top.nth(2), top.nth(0));
  await expect.poll(() => orders.at(-1)).toEqual(["enC", "enB", "enA"]);
});

test("筛选状态下前移/后移仅在可见项之间交换", async ({ page }) => {
  const { orders } = await mountMock(page);
  await page.goto("/tier");
  await page.getByLabel("企划").selectOption("Keep");
  const top = page.locator(".board .tier").first().locator(".drag");
  await expect(top).toHaveCount(2);

  // 可见项为 [Alpha, Gamma]（Beta 被隐藏）
  await top.nth(1).click();
  await expect(page.getByRole("button", { name: "后移" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "前移" })).toBeEnabled();
  await page.getByRole("button", { name: "前移" }).click();
  await expect.poll(() => orders.at(-1)).toEqual(["enC", "enA", "enB"]);
  await expect(top.nth(0)).toContainText("Gamma Live");
  await expect(top.nth(1)).toContainText("Alpha Live");

  // 再选可见首项 Gamma，前移禁用，后移应跳过隐藏项与 Alpha 交换
  await expect(page.getByRole("button", { name: "前移" })).toBeDisabled();
  await page.getByRole("button", { name: "后移" }).click();
  await expect.poll(() => orders.at(-1)).toEqual(["enA", "enC", "enB"]);
  await expect(top.nth(0)).toContainText("Alpha Live");
  await expect(top.nth(1)).toContainText("Gamma Live");
});

test("预览弹窗内删除场次后重置弹窗状态，后续单击其他卡片不误弹详情", async ({
  page,
}) => {
  await mountMock(page);
  await page.goto("/tier");
  const top = page.locator(".board .tier").first().locator(".drag");
  await top.nth(0).dblclick();
  await expect(page.locator("dialog")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "删除场次" }).click();
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(top).toHaveCount(2);

  // 单击另一张卡片仅选中，不误弹详情弹窗
  await top.nth(0).click();
  await expect(page.locator(".quick")).toBeVisible();
  await expect(page.locator("dialog")).toHaveCount(0);
});
