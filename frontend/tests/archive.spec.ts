import { test, expect, type Locator } from "@playwright/test";
import { readFileSync } from "node:fs";
test("观演档案完整流程（仅空测试实例）", async ({ page: p, request }, info) => {
  const api = "/api/v1/",
    board = api + "boards/2026";
  const snapshot = async () => (await request.get(board)).json();
  expect((await snapshot()).sessions).toHaveLength(0);
  const backup = async () => (await request.get(api + "backup")).body();
  const original = await backup(),
    empty = JSON.parse(original.toString());
  expect(empty.Data.live_events).toHaveLength(0);
  expect(empty.Data.media_assets).toHaveLength(0);
  const errors: string[] = [];
  p.on("pageerror", (e) => {
    console.log(e.message);
    errors.push(e.message);
  });
  p.on("response", (r) => {
    if (r.status() >= 400) console.log(r.url(), r.status());
  });
  p.on("dialog", (d) => d.accept());
  const button = (name: string) => p.getByRole("button", { name, exact: true });
  const field = (name: string) => p.locator("dialog [name=" + name + "]");
  const click = (name: string) => button(name).click({ timeout: 4000 });
  const settle = async (fn: () => Promise<unknown>) => {
    await Promise.all([
      p.waitForResponse((r) => r.url().endsWith(board) && r.status() === 200, {
        timeout: 6500,
      }),
      fn(),
    ]);
    await p.waitForTimeout(160);
  };
  const restore = async (data: Buffer) => {
    const headers = { "Content-Type": "application/json" };
    const res = await request.post(api + "backup", { data, headers });
    expect(res.ok(), await res.text()).toBeTruthy();
    const confirmed = await request.post(
      api + "backup?confirm=" + (await res.json()).digest,
      { data, headers },
    );
    expect(confirmed.ok(), await confirmed.text()).toBeTruthy();
  };
  try {
    await p.goto("/");
    await expect(p.getByText("我的年度现场")).toBeVisible();
    await p.screenshot({ path: info.outputPath("home.png") });
    const art = async (color: string) => ({
      name: "art.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        await p.evaluate((c) => {
          const el = document.createElement("canvas");
          el.width = 240;
          el.height = 320;
          const g = el.getContext("2d")!;
          g.fillStyle = c;
          g.fillRect(0, 0, 240, 320);
          g.fillStyle = "#fff";
          g.font = "bold 34px Arial";
          g.fillText("TEST 測試", 15, 156);
          return el.toDataURL().split(",")[1];
        }, color),
        "base64",
      ),
    });
    await click("添加第一场 Live");
    await field("title").fill("测试演出 テスト");
    await field("event_date").fill("2026-05-01");
    await field("day_label").fill("Day 1");
    await p
      .locator("dialog input[type=file]")
      .setInputFiles(await art("#753591"));
    await expect(button("移除海报")).toBeVisible();
    await settle(() => click("保存"));
    await p.locator(".recent").first().click({ timeout: 4000 });
    await click("新增场次");
    await field("event_date").fill("2026-05-02");
    await field("day_label").fill("Day 2");
    await settle(() => click("保存"));
    for (const i of [1, 2]) {
      await p.getByRole("button", { name: new RegExp("Day " + i) }).click();
      await expect(p.locator(".head p").first()).toContainText("Day " + i);
      const image = await art(i === 1 ? "#384822" : "#853122");
      await settle(() => p.locator("input[type=file]").setInputFiles(image));
      await expect(p.locator(".thumb")).toHaveCount(1);
      if (i === 1) {
        const more = await art("#eeeecc");
        const thumbs = p.locator(".thumb");
        const originalImage = await thumbs.first().getAttribute("src");
        await settle(() => p.locator("input[type=file]").setInputFiles(more));
        await expect(thumbs).toHaveCount(2);
        await settle(() => click("后移"));
        await expect(thumbs.last()).toHaveAttribute("src", originalImage!);
        await thumbs.first().click();
        await settle(() => click("删除图片"));
        await expect(thumbs).toHaveCount(1);
      }
      await click("添加视频");
      await field("url").fill("https://example.org/" + i);
      await field("title").fill("视频" + i);
      await settle(() => click("保存"));
      await p.locator("textarea[name=notes]").fill("感想" + i);
      await settle(() => click("保存感想和歌单"));
    }
    await p.locator("nav a").nth(1).click();
    const cards = p.locator(".drag"),
      tiers = p.locator(".board .tier");
    await expect(cards).toHaveCount(2);
    const drag = async (from: Locator, to: Locator) => {
      const a = (await from.boundingBox())!,
        b = (await to.boundingBox())!;
      await p.mouse.move(a.x + 20, a.y + 20);
      await p.mouse.down();
      await p.mouse.move(a.x + 35, a.y + 20);
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 20 });
      await settle(() => p.mouse.up());
    };
    const pool = tiers.last().locator(".drag"),
      top = tiers.first().locator(".drag");
    await drag(pool.first(), tiers.first());
    await expect(top).toHaveCount(1);
    await drag(pool.first(), tiers.first());
    await expect(top).toHaveCount(2);
    await drag(top.first(), top.last());
    await p.reload();
    await expect(top.first()).toContainText("Day 2");
    await expect(p.locator("dialog")).toHaveCount(0);
    await top.first().dblclick();
    await expect(p.locator("dialog")).toBeVisible();
    await p.keyboard.press("Escape");
    await click("合并");
    await p.locator("dialog input:not(:disabled)").check();
    await settle(() => click("确认合并"));
    await expect(top).toHaveCount(1);
    expect((await snapshot()).sessions).toHaveLength(2);
    await top.first().click();
    await settle(() => click("拆分"));
    await expect(top).toHaveCount(2);
    for (const mode of ["海报", "信息卡片"]) {
      await settle(() => click(mode));
      await click("导出 PNG");
      await p.getByLabel("像素倍率").selectOption(mode === "海报" ? "3" : "2");
      const [download] = await Promise.all([
        p.waitForEvent("download", { timeout: 12000 }),
        click("下载 PNG"),
      ]);
      const dest = info.outputPath(mode + ".png");
      await download.saveAs(dest);
      const bytes = readFileSync(dest);
      expect(bytes.readUInt32BE(16)).toBe(mode === "海报" ? 4320 : 2880);
      expect(bytes.length).toBeGreaterThan(20000);
      await expect(p.locator("dialog")).toHaveCount(0);
    }
    await click("管理等级");
    await settle(() => button("删除等级").first().click());
    await p.keyboard.press("Escape");
    await expect(pool).toHaveCount(2);
    await p.setViewportSize({ width: 390, height: 844 });
    await pool.first().click();
    await settle(() => p.getByLabel("移动到等级").selectOption({ index: 0 }));
    await p.getByRole("link", { name: "详情", exact: true }).click();
    await expect(p.locator("textarea[name=notes]")).toHaveValue("感想1");
    expect(
      await p.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await p.screenshot({ path: info.outputPath("mobile.png"), fullPage: true });
    const before = await snapshot();
    const bk = await backup();
    await restore(original);
    await restore(bk);
    const after = await snapshot();
    expect(after.entries).toEqual(before.entries);
    expect(after.tiers).toEqual(before.tiers);
    expect(after.media).toHaveLength(4);
    expect(after.sessions.map((x: any) => x.notes)).toEqual(["感想1", "感想2"]);
    for (const s of after.sessions) {
      const media = after.media.filter((m: any) => m.session_id === s.id);
      expect(media.find((m: any) => m.kind === "video").url).toBe(
        "https://example.org/" + s.day_label.slice(-1),
      );
      const id = media.find((m: any) => m.kind === "setlist_image").asset_id;
      expect(
        (await (await request.get(api + "assets/" + id)).body()).toString(
          "base64",
        ),
      ).toBe(JSON.parse(bk.toString()).Files[id]);
    }
    await p.goto("/lives");
    await click("导入");
    await p
      .locator("dialog input[type=file]")
      .setInputFiles("public/example.csv");
    await p.getByText("确认全部出席").click();
    await settle(() => click("确认导入"));
    expect((await snapshot()).sessions).toHaveLength(4);
    expect(errors).toEqual([]);
  } finally {
    await restore(original);
  }
});

