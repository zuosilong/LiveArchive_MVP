import { Supplement, supplement } from "./supplement";
import { useState } from "react";
import { Link } from "react-router-dom";
import Papa from "papaparse";
import { Plus, Upload, LayoutGrid, List } from "lucide-react";
import {
  filter,
  date,
  save,
  upload,
  useArchive,
  sessionBadge,
  report,
  toast,
  request,
  type Live,
  type Session,
  asset,
} from "./store";
import { Modal, Poster, Images, Filters } from "./ui";
type Close = { close: () => void };
const fields = [
  "title",
  "event_date",
  "venue",
  "city",
  "project",
  "day_label",
  "country",
  "performers",
  "source_url",
  "group",
] as const;
const labels = [
  "演出名称",
  "日期",
  "场馆",
  "城市",
  "企划",
  "场次标记",
  "国家 / 地区",
  "出演人员（逗号分隔）",
  "来源链接",
  "归组名",
];
export function Editor({
  live,
  s,
  close,
}: { live?: Live; s?: Session } & Close) {
  const { year } = useArchive();
  const [poster, set] = useState(live?.poster_asset_id || ""),
    [loading, wait] = useState(false);
  const initial = {
    ...live,
    ...s,
    performers: s?.performers?.join(", ") || "",
  };
  return (
    <Modal
      title={s ? "编辑演出和场次" : live ? "新增场次" : "添加 Live"}
      close={close}
    >
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          const v = Object.fromEntries(new FormData(e.currentTarget)) as Record<
            string,
            string
          >;
          if (
            await save(s ? "edit" : "create", {
              ...v,
              poster,
              EventID: live?.id,
              SessionID: s?.id,
              performers: v.performers
                .split(/[,，、]/)
                .map((s) => s.trim())
                .filter(Boolean),
            })
          )
            close();
        }}
      >
        {fields.slice(0, 9).map((k, i) => (
          <label key={k}>
            {labels[i]}
            <input
              name={k}
              type={i === 1 ? "date" : i === 8 ? "url" : "text"}
              min={year + "-01-01"}
              max={year + "-12-31"}
              required={i < 2}
              readOnly={!!live && !s && (i === 0 || i === 4)}
              defaultValue={k !== "group" ? initial[k] : ""}
              placeholder={i === 5 ? "例如 Day 1" : undefined}
            />
          </label>
        ))}
        {(!live || s) && (
          <>
            <label>
              演出简介
              <input name="description" defaultValue={live?.description} />
            </label>
            <div className="full">
              {poster && (
                <div className="row">
                  <img width="64" src={asset(poster)} />
                  <button type="button" onClick={() => set("")}>
                    移除海报
                  </button>
                </div>
              )}
              <Images
                add={async (f) => {
                  wait(true);
                  try {
                    set(await upload(f[0]));
                  } catch (e) {
                    report(e);
                  } finally {
                    wait(false);
                  }
                }}
              />
            </div>
          </>
        )}
        <small>当前年度 {year} · 名称、简介、企划和海报由所有场次共享</small>
        <button disabled={loading} className="primary">
          {loading ? "上传中…" : "保存"}
        </button>
      </form>
    </Modal>
  );
}
type RecordRow = Record<(typeof fields)[number], string> & {
  chosen: boolean;
  EventID: string;
  source_event_id: string;
};
export function Importer({ close }: Close) {
  const { year, data } = useArchive();
  const [rows, set] = useState<RecordRow[]>([]),
    [user, name] = useState(""),
    [info, msg] = useState(""),
    [busy, wait] = useState(false);
  function preview(arr: unknown, notice: string) {
    if (!Array.isArray(arr) || !arr.length || arr.length > 2000) {
      set([]);
      msg(notice + " · 没有可预览的场次或超过 2000 条");
      return;
    }
    if (
      arr.some((obj) => !obj || typeof obj !== "object" || Array.isArray(obj))
    )
      throw Error("JSON 数组中的每一项必须是对象");
    const list = arr.map(
      (obj) =>
        Object.fromEntries([
          ...Object.entries(obj as Record<string, unknown>).map(([k, v]) => [
            k.toLowerCase(),
            Array.isArray(v) ? v.join(", ") : String(v ?? ""),
          ]),
          ["chosen", false],
          ["EventID", ""],
        ]) as RecordRow,
    );
    if (list.some((r) => !r.title || !r.event_date))
      throw Error("需要 title 和 event_date 字段");
    set(list);
    msg(
      notice +
        " · 共 " +
        list.length +
        " 条，勾选实际参加的场次。相同归组名将共用第一条的演出信息。",
    );
  }
  async function read(f: File) {
    set([]);
    try {
      const text = await f.text();
      if (/\.json$/i.test(f.name)) preview(JSON.parse(text), "JSON");
      else {
        const csv = Papa.parse(text, {
          header: true,
          skipEmptyLines: "greedy",
        });
        if (csv.errors.length) throw Error(csv.errors[0].message);
        preview(csv.data, "CSV");
      }
    } catch (e) {
      msg(
        e instanceof Error
          ? e.name === "SyntaxError"
            ? "JSON 格式无效：" + e.message
            : e.message
          : String(e),
      );
    }
  }
  return (
    <Modal title="导入观演记录" wide close={close}>
      <div className="row">
        <input
          className="grow"
          placeholder="Eventernote 用户名或公开主页链接"
          value={user}
          onChange={(e) => name(e.target.value)}
        />
        <button
          disabled={busy || !user}
          onClick={async () => {
            wait(true);
            set([]);
            msg("正在读取公开页面…");
            try {
              const j = await request(
                "imports/eventernote/preview",
                JSON.stringify({ User: user, Year: year }),
              );
              preview(j.rows, j.message);
            } catch (e) {
              msg(String(e));
            } finally {
              wait(false);
            }
          }}
        >
          预览 {year} 年
        </button>
        <label className="btn primary">
          <Upload />
          CSV / JSON
          <input
            type="file"
            hidden
            disabled={busy}
            accept=".csv,.json"
            onChange={(e) => {
              if (e.target.files?.[0]) read(e.target.files[0]);
              e.target.value = "";
            }}
          />
        </label>
        <a href="/example.csv" download>
          下载示例
        </a>
      </div>
      <p className="my-5">
        {info ||
          "仅读取公开列表，最多 12 页。若站点不可用，可上传 UTF-8 CSV 或 JSON 数组。"}{" "}
        重复记录会跳过。
      </p>
      {rows.length > 0 && (
        <>
          <label className="row">
            <input
              type="checkbox"
              checked={rows.every((r) => r.chosen)}
              onChange={(e) =>
                set(rows.map((r) => ({ ...r, chosen: e.target.checked })))
              }
            />
            确认全部出席
          </label>
          <div className="overflow-auto max-h-[45vh] my-4">
            <table>
              <thead>
                <tr>
                  <th>出席</th>
                  {labels.map((l) => (
                    <th key={l}>{l}</th>
                  ))}
                  <th>归入已有演出</th>
                  <th>来源 ID</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>
                      <input
                        type="checkbox"
                        checked={r.chosen}
                        onChange={() => {
                          r.chosen = !r.chosen;
                          set([...rows]);
                        }}
                      />
                    </td>
                    {fields.map((k) => (
                      <td key={k}>
                        <input
                          aria-label={k}
                          type={k === "event_date" ? "date" : "text"}
                          value={r[k] || ""}
                          onChange={(e) => {
                            r[k] = e.target.value;
                            set([...rows]);
                          }}
                        />
                      </td>
                    ))}
                    <td>
                      <select
                        value={r.EventID}
                        onChange={(e) => {
                          r.EventID = e.target.value;
                          set([...rows]);
                        }}
                      >
                        <option value="">新建</option>
                        {data!.events.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.title}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>{r.source_event_id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            className="primary"
            disabled={!rows.some((r) => r.chosen)}
            onClick={async () => {
              const result = await save("import", {
                Rows: rows
                  .filter((r) => r.chosen)
                  .map((r) => ({
                    ...r,
                    performers: (r.performers || "")
                      .split(/[,，、]/)
                      .map((x) => x.trim())
                      .filter(Boolean),
                  })),
              });
              if (result) {
                if (rows.some((r) => r.chosen && r.source_event_id))
                  void supplement();
                close();
                toast(
                  "已导入 " +
                    result.added +
                    " 场，跳过 " +
                    result.skipped +
                    " 场",
                );
              }
            }}
          >
            确认导入
          </button>
        </>
      )}
    </Modal>
  );
}
export function LibraryPage() {
  const { events, sessions } = useArchive((s) => s.data!);
  const [q, query] = useState(""),
    [p, project] = useState(""),
    [day, setDay] = useState(""),
    [timeline, toggle] = useState(false),
    [dialog, set] = useState("");
  const list = sessions.filter(
    (s) =>
      (!day || s.event_date === day) &&
      filter(
        events.find((e) => e.id === s.event_id)!,
        q,
        p,
      ),
  );
  return (
    <>
      <div className="row between mb-6">
        <h1>我的 Live</h1>
        <div className="row">
          <Supplement />
          <button onClick={() => set("import")}>
            <Upload />
            导入
          </button>
          <button className="primary" onClick={() => set("add")}>
            <Plus />
            添加 Live
          </button>
        </div>
      </div>
      <div className="row mb-6">
        <Filters {...{ q, query, p, project }} />
        <input
          type="date"
          aria-label="日期"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
        <button onClick={() => toggle(!timeline)}>
          {timeline ? (
            <>
              <LayoutGrid />
              海报墙
            </>
          ) : (
            <>
              <List />
              时间轴
            </>
          )}
        </button>
      </div>
      {!list.length && (
        <div className="empty panel">
          暂无匹配场次，可添加 Live 或调整筛选条件。
        </div>
      )}
      <div className={timeline ? "panel" : "wall"}>
        {list
          .filter(
            (s, i) =>
              timeline ||
              list.findIndex((x) => x.event_id === s.event_id) === i,
          )
          .map((s) => {
            const e = events.find((e) => e.id === s.event_id)!;
            const group = sessions.filter((x) => x.event_id === e.id);
            const badge = sessionBadge(group);
            return (
              <Link
                to={"/lives/" + e.id + "?session=" + s.id}
                className={timeline ? "recent" : "tile"}
                key={s.id}
              >
                <div className={timeline ? "contents" : "relative"}>
                  <Poster
                    live={
                      timeline && s.original_poster
                        ? { ...e, poster_asset_id: s.original_poster }
                        : e
                    }
                  />
                  {!timeline && badge && (
                    <span className="session-badge">{badge}</span>
                  )}
                </div>
                <div className="min-w-0">
                  <strong
                    className="block truncate"
                    title={(timeline && s.original_title) || e.title}
                  >
                    {(timeline && s.original_title) || e.title}
                  </strong>
                  <small>
                    {timeline
                      ? date(s)
                      : [
                          ...new Set(group.map((x) => x.event_date.slice(5))),
                        ].join(" / ") +
                        " · " +
                        [s.city, s.venue].filter(Boolean).join(" · ")}{" "}
                    {!timeline && " · " + group.length + " 场"}
                  </small>
                </div>
              </Link>
            );
          })}
      </div>
      {dialog === "add" && <Editor close={() => set("")} />}
      {dialog === "import" && <Importer close={() => set("")} />}
    </>
  );
}
