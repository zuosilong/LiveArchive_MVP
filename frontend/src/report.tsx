import { useState, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useArchive, type Session, date } from "./store";
import { Modal, Poster } from "./ui";
import { parseSetlist } from "./setlist";
import { total } from "./scores";
import "./report.css";

const norm = (x: string) =>
  x
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[•·・]/g, "·")
    .replace(/[’‘]/g, "'");
function tracks(s: Session) {
  const { body } = parseSetlist(s.setlist_text || "");
  const lines = body
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
  const prefix =
    /^(?:(?:M|EN|ReBoot)\s*)?\d{1,3}(?:[-–]\d+)?(?:[.:：、．)）]\s*|\s+)/i;
  const first = lines.findIndex((x) => prefix.test(x));
  const opening =
    first > 1 &&
    /^M1\s/.test(lines[first]) &&
    !lines.slice(0, first).some((x) => /^(【|①|オープニング)/.test(x));
  const artistSuffix =
    lines.filter((x) => /^M\d+：.+（.+）$/.test(x)).length > lines.length / 2;
  let unnumbered = first < 0;
  const result: string[] = [];
  for (const [index, raw] of lines.entries()) {
    let x = raw;
    if (first >= 0 && x.startsWith("【")) unnumbered = false;
    if (x.startsWith("曲序未核实")) unnumbered = true;
    if (
      /^(?:【|[①-⑳]|曲序|核对说明|来源[（(]|https?:|[（(]新曲|.*待补|エンディングSE|[＜～~]*(?:アンコール|encore)[＞～~]*$|MC\d*$)/i.test(
        x,
      )
    )
      continue;
    if (!unnumbered && !prefix.test(x) && !(opening && index < first)) continue;
    x = x
      .replace(prefix, "")
      .replace(/^riya — /i, "")
      .split(" — ")[0]
      .replace(/（short ver\.）$/i, "")
      .trim();
    if (artistSuffix) x = x.replace(/（[^（）]+）$/, "");
    const parts = x.split(" / ");
    const titles =
      parts.length >= 4 && parts.length % 2 === 0
        ? parts.filter((_, i) => i % 2 === 0)
        : [parts[0]];
    result.push(...titles.filter(Boolean));
  }
  return result;
}
type Group = { name: string; list: Session[] };
function group(rows: Session[], keys: (s: Session) => string[]) {
  const map = new Map<string, Group>();
  for (const s of rows)
    for (const name of keys(s)) {
      const key = norm(name || "");
      if (!key) continue;
      if (!map.has(key)) map.set(key, { name: name.trim(), list: [] });
      const list = map.get(key)!.list;
      if (list.at(-1) !== s) list.push(s);
    }
  return [...map.values()].sort((a, b) => b.list.length - a.list.length);
}
const href = (s: Session) => "/lives/" + s.event_id + "?session=" + s.id;
export function Report() {
  const {
    events,
    sessions,
    board: { year },
  } = useArchive((x) => x.data!);
  const [params, set] = useSearchParams(),
    songs = params.get("tab") === "songs";
  const [selected, show] = useState<Group | null>(null),
    [q, search] = useState(""),
    [limit, more] = useState(30),
    [scope, filter] = useState("全部");
  const [offline, toggle] = useState(false);
  const lives = new Map(events.map((e) => [e.id, e]));
  const title = (s: Session) =>
    s.original_title || lives.get(s.event_id)!.title;
  const rows = sessions
    .filter(
      (s) =>
        !/[【\[](中止|取消|公演中止)[】\]]/.test(title(s)) &&
        (!offline || s.rating?.mode !== "配信"),
    )
    .sort((a, b) => a.event_date.localeCompare(b.event_date));
  const days = group(rows, (s) => [s.event_date]),
    cities = group(rows, (s) => [s.city]),
    venues = group(rows, (s) => [s.venue]),
    artists = group(rows, (s) => s.performers || []);
  const rated = rows
    .filter((s) => s.rating)
    .sort((a, b) => total(b.rating!.values) - total(a.rating!.values));
  const music = useMemo(
    () => new Map(sessions.map((s) => [s.id, tracks(s)])),
    [sessions],
  );
  const covered = rows.filter((s) => music.get(s.id)!.length);
  const partial = covered.filter((s) =>
    s.setlist_text.includes("【歌单待补】"),
  );
  const all = group(covered, (s) => music.get(s.id)!);
  const found = all.filter(
    (g) =>
      norm(g.name).includes(norm(q)) &&
      (scope === "全部" ||
        (scope === "多次" ? g.list.length > 1 : g.list.length === 1)),
  );
  function rank(list: Group[]) {
    return list.map((g) => (
      <button className="rec-rank" key={g.name} onClick={() => show(g)}>
        <i
          style={{ width: (100 * g.list.length) / list[0].list.length + "%" }}
        />
        <span>{g.name}</span>
        <b>{g.list.length} 场</b>
      </button>
    ));
  }
  function leaders(label: string, list: Group[]) {
    return (
      <section className="panel">
        <h2>
          {label}
          <small>{list.length}</small>
        </h2>
        {rank(list.slice(0, 5))}
        {!list.length && <small>未记录</small>}
        {list.length > 5 && (
          <details>
            <summary>查看其余 {list.length - 5} 项</summary>
            {rank(list.slice(5))}
          </details>
        )}
      </section>
    );
  }
  function card(s: Session, label: string) {
    const e = lives.get(s.event_id)!;
    return (
      <Link key={s.id} className="rec-live" to={href(s)}>
        <Poster
          live={{
            ...e,
            poster_asset_id: s.original_poster || e.poster_asset_id,
          }}
        />
        <div>
          <small>{label}</small>
          <strong>{title(s)}</strong>
          <small>{date(s)}</small>
        </div>
      </Link>
    );
  }
  const stats = songs
    ? [
        [covered.length, "有歌单的场次"],
        [all.length, "不同曲名"],
        [all.reduce((n, g) => n + g.list.length, 0), "曲目场次合计"],
        [all.filter((g) => g.list.length > 1).length, "多场出现的曲名"],
      ]
    : [
        [rows.length, "场演出"],
        [days.length, "个观演日"],
        [cities.length, "座城市"],
        [venues.length, "个会场"],
      ];
  return (
    <div className="rec space-y-5">
      <div className="row between">
        <div className="row">
          {["年度回顾", "歌单统计"].map((x, i) => (
            <button
              key={x}
              className={songs === !!i ? "active" : ""}
              onClick={() => set(i ? { tab: "songs" } : {})}
            >
              {x}
            </button>
          ))}
        </div>
        <label className="row">
          <input
            type="checkbox"
            checked={offline}
            onChange={() => toggle(!offline)}
          />
          排除已标记的配信
        </label>
      </div>
      <section className="rec-hero">
        <small>LIVE ARCHIVE　 /　 {songs ? "SETLIST" : "YEAR IN REVIEW"}</small>
        <h1>
          {year} {songs ? "现场歌单" : "年度观演报告"}
        </h1>
        <div className="rec-stats">
          {stats.map(([n, label]) => (
            <div key={label}>
              <b>{n}</b>
              {label}
            </div>
          ))}
        </div>
      </section>
      <small>
        按独立场次统计，已排除 {sessions.length - rows.length}{" "}
        场（标题标注中止、取消{offline ? "及配信" : ""}）。
      </small>
      {!rows.length ? (
        <p className="panel">当前范围没有演出记录。</p>
      ) : songs ? (
        <>
          <div className="row">
            <button onClick={() => show({ name: "待补歌单", list: partial })}>
              部分记录 {partial.length}
            </button>
            <button
              onClick={() =>
                show({
                  name: "缺少文字歌单",
                  list: rows.filter((s) => !music.get(s.id)!.length),
                })
              }
            >
              缺少文字歌单 {rows.length - covered.length}
            </button>
          </div>
          {covered.length >= 2 && (
            <SongDiff rows={covered} music={music} title={title} />
          )}
          <section className="panel">
            <h2>曲目排行</h2>
            <p className="muted text-sm">
              按曲名归并，同场重复只计一次。含部分歌单，串烧与同名曲可能合并。点击曲名查看场次。
            </p>
            <div className="row my-4">
              <input
                className="grow"
                placeholder="搜索曲名"
                value={q}
                onChange={(e) => {
                  search(e.target.value);
                  more(30);
                }}
              />
              <select
                aria-label="出现频率"
                value={scope}
                onChange={(e) => {
                  filter(e.target.value);
                  more(30);
                }}
              >
                {["全部", "多次", "仅一次"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </div>
            {rank(found.slice(0, limit))}
            {!found.length && <p>没有匹配的曲目</p>}
            {limit < found.length && (
              <button className="mt-3" onClick={() => more(limit + 50)}>
                继续显示 · 还有 {found.length - limit} 首
              </button>
            )}
          </section>
        </>
      ) : (
        <>
          <section className="panel">
            <h2>
              活动日历{" "}
              <small>
                {days.filter((g) => g.list.length > 1).length} 天有多场演出
              </small>
            </h2>
            <div className="rec-cal">
              {Array.from({ length: 12 }, (_, i) => {
                const month = year + "-" + String(i + 1).padStart(2, "0"),
                  list = rows.filter((s) => s.event_date.startsWith(month));
                return (
                  <div key={month}>
                    <button
                      disabled={!list.length}
                      onClick={() => show({ name: month, list })}
                    >
                      {i + 1} 月 · {list.length} 场
                    </button>
                    <div>
                      {Array.from(
                        { length: new Date(year, i + 1, 0).getDate() },
                        (_, d) => {
                          const name =
                              month + "-" + String(d + 1).padStart(2, "0"),
                            g = days.find((x) => x.name === name);
                          const style = d
                            ? {}
                            : {
                                gridColumnStart:
                                  ((new Date(year, i, 1).getDay() + 6) % 7) + 1,
                              };
                          return g ? (
                            <button
                              style={style}
                              key={d}
                              title={name + " · " + g.list.length + " 场"}
                              className={g.list.length > 1 ? "multi" : ""}
                              onClick={() => show(g)}
                            >
                              {d + 1}
                            </button>
                          ) : (
                            <span style={style} key={d}>
                              {d + 1}
                            </span>
                          );
                        },
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <small>
              周一开始 · 紫色为单场，金色为多场。点击月份或日期查看演出。
            </small>
          </section>
          <div className="columns">
            {leaders("年度艺人及组合", artists)}
            {leaders("年度会场", venues)}
            {leaders("城市足迹", cities)}
            {leaders(
              "多次听到的歌",
              all.filter((g) => g.list.length > 1),
            )}
          </div>
          <section className="panel">
            <h2>特别回忆</h2>
            {card(rows[0], "年度首场")}
            {rows.length > 1 && card(rows[rows.length - 1], "最近一场")}
            {rated.length > 0 &&
              card(
                rated[0],
                "个人最高分 · " + total(rated[0].rating!.values).toFixed(2),
              )}
          </section>
        </>
      )}
      {selected && (
        <Modal
          title={selected.name + " · " + selected.list.length + " 场"}
          close={() => show(null)}
        >
          {selected.list.map((s) => card(s, s.event_date))}
        </Modal>
      )}
    </div>
  );
}

function SongDiff({
  rows,
  music,
  title,
}: {
  rows: Session[];
  music: Map<string, string[]>;
  title: (s: Session) => string;
}) {
  const [a, setA] = useState(""),
    [b, setB] = useState("");
  const left = rows.find((x) => x.id === a) || rows[0];
  const right =
    rows.find((x) => x.id === b && x !== left) ||
    rows.find((x) => x.event_id === left.event_id && x !== left) ||
    rows.find((x) => x !== left)!;
  const [one, two] = [left, right].map(
    (s) => new Map(music.get(s.id)!.map((x) => [norm(x), x])),
  );
  const common = [...one.keys()].filter((x) => two.has(x));
  const diff = [
    common.map((x) => one.get(x)!),
    ...[one, two].map((m) =>
      [...m].filter(([k]) => !common.includes(k)).map(([, v]) => v),
    ),
  ];
  return (
    <details className="panel rec-diff">
      <summary>两场歌单对比</summary>
      <div className="columns">
        {[left, right].map((s, i) => (
          <label key={i}>
            场次 {i ? "B" : "A"}
            <select
              value={s.id}
              onChange={(e) => (i ? setB : setA)(e.target.value)}
            >
              {rows.map((x) => (
                <option
                  key={x.id}
                  disabled={i === 1 && x === left}
                  value={x.id}
                >
                  {x.event_date.slice(5)} {x.display_label} {title(x)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p className="my-4">
        共同曲目占两场去重曲目的{" "}
        {Math.round(
          (100 * common.length) / (one.size + two.size - common.length),
        )}
        %
      </p>
      {diff.map((list, i) => (
        <details key={i}>
          <summary>
            {["共同曲目", "仅 A 场", "仅 B 场"][i]} · {list.length} 首
          </summary>
          {list.map((x) => (
            <p key={x}>{x}</p>
          ))}
        </details>
      ))}
    </details>
  );
}
