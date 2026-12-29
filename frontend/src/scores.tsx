import { useState } from "react";
import { Link } from "react-router-dom";
import { Star, Trophy } from "lucide-react";
import { save, useArchive, date, type Session } from "./store";
import { Modal, Poster } from "./ui";
import "./scores.css";

const metrics = [
  "演出编排",
  "歌单",
  "演出水平",
  "活动氛围",
  "舞台制作",
  "现场体验",
  "情感价值",
  "性价比",
  "推荐程度",
  "主观满足度",
];
const weights = [15, 20, 20, 15, 10, 5, 15];
export function total(values: number[]) {
  const sum = weights.reduce((a, w, i) => a + (values[i] ? w : 0), 0);
  return sum ? weights.reduce((a, w, i) => a + w * values[i], 0) / sum : 0;
}
const fmt = (v: number) => (v ? v.toFixed(2) : "—");
export function ScoreBadge({ sessions }: { sessions: Session[] }) {
  const scores = sessions.flatMap((s) =>
    s.rating ? [total(s.rating.values)] : [],
  );
  if (!scores.length) return null;
  const value = fmt(scores.reduce((sum, n) => sum + n, 0) / scores.length);
  const label =
    sessions.length > 1
      ? "已评 " + scores.length + "/" + sessions.length + " 场均分"
      : "综合评分";
  return (
    <b
      className="tier-score"
      title={label + " " + value}
      aria-label={label + " " + value}
    >
      {sessions.length > 1 ? "均" : "★"} {value}
    </b>
  );
}
type Item = { s: Session; name: string; score: number };
export function RateButton({
  session: s,
  title,
  detail = false,
}: {
  session: Session;
  title: string;
  detail?: boolean;
}) {
  const [open, set] = useState(false);
  return (
    <>
      <button className="rate-link" onClick={() => set(true)}>
        <Star />
        {s.rating
          ? fmt(total(s.rating.values)) + (detail ? " 分 · 修改评分" : " 分")
          : "评分"}
      </button>
      {open && <Editor s={s} title={title} close={() => set(false)} />}
    </>
  );
}
function Editor({
  s,
  title,
  close,
}: {
  s: Session;
  title: string;
  close: () => void;
}) {
  const busy = useArchive((x) => x.busy);
  const [mode, watch] = useState(s.rating?.mode || "现地"),
    [values, update] = useState<number[]>(
      s.rating?.values || metrics.map(() => 0),
    ),
    [comment, write] = useState(s.rating?.comment || "");
  const score = total(values);
  async function submit(clear = false) {
    if (clear && !confirm("清除这场的评分和短评？")) return;
    if (
      await save(clear ? "clearRating" : "rate", {
        SessionID: s.id,
        rating: { mode, values, comment },
      })
    )
      close();
  }
  function metric(name: string, i: number) {
    return (
      <fieldset key={name} className="score-field">
        <legend>
          {name} <small>{weights[i] ? weights[i] + "%" : ""}</small>
        </legend>
        <div>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0].map((n) => (
            <button
              key={n}
              aria-label={name + " " + (n || "跳过")}
              aria-pressed={values[i] === n}
              className={values[i] === n ? "active" : ""}
              onClick={() => update(values.map((v, k) => (k === i ? n : v)))}
            >
              {n || "跳过"}
            </button>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <Modal title="现场评分" close={close}>
      <h3>{title}</h3>
      <small>{date(s)}</small>
      <div className="row between my-4">
        <div className="row">
          {["现地", "配信"].map((m) => (
            <button
              key={m}
              className={mode === m ? "active" : ""}
              onClick={() => watch(m)}
            >
              {m}
            </button>
          ))}
        </div>
        <strong className="score-total" aria-live="polite">
          {fmt(score)} / 10
        </strong>
      </div>
      <small>至少评一项。跳过的项目不参与加权。</small>
      {metrics.slice(0, 7).map(metric)}
      <details
        className="my-4"
        open={values.slice(7).some(Boolean) || undefined}
      >
        <summary className="cursor-pointer">独立指标 · 不计入综合分</summary>
        {metrics.slice(7).map((m, i) => metric(m, i + 7))}
      </details>
      <label>
        个人短评 · {comment.length}/80
        <input
          value={comment}
          maxLength={80}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <div className="row mt-4">
        <button
          className="primary"
          disabled={!score || busy}
          onClick={() => submit()}
        >
          保存评分
        </button>
        {s.rating && (
          <button disabled={busy} onClick={() => submit(true)}>
            清除评分
          </button>
        )}
      </div>
    </Modal>
  );
}
const colors = ["#bba5ff", "#65e3bf"];
function Compare({ items }: { items: Item[] }) {
  const [a, setA] = useState(""),
    [b, setB] = useState("");
  if (items.length < 2)
    return <p className="panel">至少为两场演出评分后，即可对比。</p>;
  const left = items.find((x) => x.s.id === a) || items[0],
    right =
      items.find((x) => x.s.id === b && x !== left) ||
      items.find((x) => x !== left)!;
  const pair = [left, right];
  function point(i: number, v: number) {
    const angle = (2 * Math.PI * i) / 7;
    return [200 + 11 * v * Math.sin(angle), 162 - 11 * v * Math.cos(angle)];
  }
  return (
    <section className="panel">
      <div className="columns">
        {pair.map((x, j) => (
          <label key={j}>
            <b style={{ color: colors[j] }}>
              {j ? "B" : "A"} · {fmt(x.score)} 分
            </b>
            <select
              aria-label={j ? "演出 B" : "演出 A"}
              value={x.s.id}
              onChange={(e) => (j ? setB : setA)(e.target.value)}
            >
              {items.map((y) => (
                <option
                  key={y.s.id}
                  value={y.s.id}
                  disabled={j === 1 && y === left}
                >
                  {y.s.event_date.slice(5)} {y.s.display_label} {y.name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="columns mt-5">
        <div>
          <svg
            className="score-radar"
            viewBox="0 0 400 320"
            role="img"
            aria-label="七项评分对比"
          >
            {[2, 4, 6, 8, 10].map((v) => (
              <polygon
                key={v}
                points={weights.map((_, i) => point(i, v).join(",")).join(" ")}
                stroke="#484759"
                fill="none"
              />
            ))}
            {weights.map((_, i) => {
              const [x, y] = point(i, 10),
                [tx, ty] = point(i, 13.5);
              return (
                <g key={i}>
                  <line x1="200" y1="162" x2={x} y2={y} stroke="#484759" />
                  <text
                    x={tx}
                    y={ty + 4}
                    fill="#cccbd8"
                    fontSize="13"
                    textAnchor="middle"
                  >
                    {metrics[i]}
                  </text>
                </g>
              );
            })}
            {pair.map(({ s }, j) => {
              const vs = s.rating!.values.slice(0, 7);
              return (
                <g key={j} stroke={colors[j]} strokeWidth={2}>
                  {vs.every(Boolean) && (
                    <polygon
                      fill={colors[j]}
                      fillOpacity=".12"
                      points={vs.map((v, i) => point(i, v).join(",")).join(" ")}
                    />
                  )}
                  {vs.map((v, i) => {
                    if (!v) return null;
                    const [x, y] = point(i, v),
                      n = (i + 1) % 7,
                      [u, w] = point(n, vs[n]);
                    return (
                      <g key={i}>
                        {!!vs[n] && <line x1={x} y1={y} x2={u} y2={w} />}
                        <circle cx={x} cy={y} r={j ? 2 : 4} fill={colors[j]} />
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>
          <small>每圈 2 分，跳过的指标留空。</small>
        </div>
        <table className="score-table">
          <thead>
            <tr>
              <th>指标</th>
              <th>A</th>
              <th>B</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map((m, i) => (
              <tr key={m}>
                <td>{m}</td>
                {pair.map((x, j) => (
                  <td key={j} style={{ color: colors[j] }}>
                    {x.s.rating!.values[i] || "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
export function Scores() {
  const { sessions, events, board } = useArchive((x) => x.data!);
  const [tab, view] = useState(0),
    [mode, filter] = useState("全部"),
    [status, select] = useState("全部"),
    [q, search] = useState("");
  const lives = new Map(events.map((e) => [e.id, e]));
  const items = sessions.map((s) => ({
    s,
    name: s.original_title || lives.get(s.event_id)!.title,
    score: s.rating ? total(s.rating.values) : 0,
  }));
  const rated = items.filter((x) => x.s.rating),
    pool = rated
      .filter((x) => mode === "全部" || x.s.rating?.mode === mode)
      .sort((a, b) => b.score - a.score);
  const list =
    tab === 1
      ? pool
      : items.filter(
          (x) =>
            (status === "全部" || (status === "已评") === !!x.s.rating) &&
            (x.name + " " + date(x.s))
              .toLowerCase()
              .includes(q.trim().toLowerCase()),
        );
  const link = (s: Session) => "/lives/" + s.event_id + "?session=" + s.id;
  return (
    <div className="scores space-y-5">
      <div className="row between">
        <h1>{board.year} 现场评分</h1>
        <small>
          个人评分 · 已评 {rated.length} / {items.length} 场 · 不影响年度 Tier
        </small>
      </div>
      <div className="row between">
        <div className="row score-tabs">
          {["现场打分", "综合榜", "雷达对比", "单项奖"].map((t, i) => (
            <button
              key={t}
              className={i === tab ? "active" : ""}
              onClick={() => view(i)}
            >
              {t}
            </button>
          ))}
        </div>
        {tab > 0 && (
          <select
            aria-label="观看方式"
            value={mode}
            onChange={(e) => filter(e.target.value)}
          >
            {["全部", "现地", "配信"].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        )}
      </div>
      {!tab && (
        <div className="row">
          <input
            placeholder="搜索演出、日期或场馆"
            value={q}
            onChange={(e) => search(e.target.value)}
            className="grow"
          />
          <select
            aria-label="评分状态"
            value={status}
            onChange={(e) => select(e.target.value)}
          >
            {["全部", "待评", "已评"].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </div>
      )}
      {tab === 2 ? (
        <Compare items={pool} />
      ) : tab === 3 ? (
        <div className="columns">
          {metrics.slice(0, 7).map((m, i) => {
            const high = Math.max(0, ...pool.map((x) => x.s.rating!.values[i]));
            return (
              <section key={m} className="panel space-y-3">
                <h2>
                  <Trophy />
                  {m}
                  <strong className="ml-auto">
                    {high ? high + " 分" : "待评"}
                  </strong>
                </h2>
                {high > 0 &&
                  pool
                    .filter((x) => x.s.rating!.values[i] === high)
                    .map((x) => (
                      <Link key={x.s.id} to={link(x.s)}>
                        {x.s.event_date.slice(5)} · {x.name} {x.s.display_label}
                      </Link>
                    ))}
              </section>
            );
          })}
        </div>
      ) : (
        <section className="panel">
          {!list.length && (
            <p>
              {items.length
                ? "暂无符合条件的场次，请调整筛选或先评分。"
                : "请先在「我的 Live」添加演出。"}
            </p>
          )}
          {list.map(({ s, name, score }, i) => {
            const live = lives.get(s.event_id)!;
            return (
              <div key={s.id} className="score-item">
                {tab === 1 && (
                  <b>#{pool.findIndex((x) => x.score === score) + 1}</b>
                )}
                <Link className="min-w-0 grow" to={link(s)}>
                  <Poster
                    live={{
                      ...live,
                      poster_asset_id:
                        s.original_poster || live.poster_asset_id,
                    }}
                  />
                  <div className="min-w-0">
                    <strong>{name}</strong>
                    <small className="block">{date(s)}</small>
                    {s.rating && (
                      <p>
                        {s.rating.mode} · 已评{" "}
                        {s.rating.values.slice(0, 7).filter(Boolean).length}/7
                        项 {s.rating.comment}
                      </p>
                    )}
                  </div>
                </Link>
                <RateButton session={s} title={name} />
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
