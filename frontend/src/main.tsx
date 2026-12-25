import { Progress } from "./supplement";
import { Scores } from "./scores";
import { Component, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  NavLink,
  Route,
  Routes,
  Link,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  AudioLines,
  ArrowUpRight,
  Plus,
  Layers,
  Ticket,
  MapPin,
  ArrowRight,
  Upload,
  Download,
  Library,
  CalendarDays,
  Activity,
  Settings2,
} from "lucide-react";
import { api, useArchive, load, request, report, toast, date } from "./store";
import { Poster } from "./ui";
import { LibraryPage, Editor, Importer } from "./library";
import { Board } from "./board";
import { DetailsPage } from "./details";
import "./style.css";
function Home() {
  const { year, data } = useArchive();
  const { events, sessions, tiers, entries } = data!;
  const [dialog, set] = useState("");
  const cities = new Set(sessions.map((s) => s.city.trim()).filter(Boolean));
  const unknown = sessions.filter((s) => !s.city.trim()).length;
  const ranked = entries.filter((e) => e.tier_id).length;
  return (
    <>
      <div className="hero">
        <div className="art" aria-hidden="true">
          <div className="vinyl">
            <div>
              LA<span>●</span>
            </div>
          </div>
          <div className="ticket">
            <div className="row between">
              LIVE ARCHIVE <AudioLines />
            </div>
            <b>{year}</b>
            <div className="barcode" />
            <small>ADMIT ONE　 /　 ALL ACCESS</small>
          </div>
        </div>
        <div className="relative">
          <div className="eyebrow">
            <i />
            {year} &nbsp; ANNUAL RECAP
          </div>
          <h1>我的年度现场</h1>
          <p>
            {sessions.length
              ? "已记录 " +
                sessions.length +
                " 场 Live，还有 " +
                (entries.length - ranked) +
                " 个条目待排名。"
              : "从第一场 Live 开始，记录这一年的现场。"}
          </p>
          <div className="row mt-7">
            <Link className="primary btn" to="/tier">
              <Layers />
              制作年度榜单
              <ArrowUpRight />
            </Link>
            <button onClick={() => set("import")}>
              <Upload />
              导入记录
            </button>
          </div>
        </div>
      </div>
      <div className="stats">
        {[
          { Icon: Ticket, label: "观演场次", n: sessions.length, unit: "场" },
          {
            Icon: CalendarDays,
            label: "演出总数",
            n: events.length,
            unit: "个",
          },
          { Icon: MapPin, label: "足迹城市", n: cities.size, unit: "座" },
        ].map(({ Icon, label, n, unit }, i) => (
          <div className="panel row" key={label}>
            <div className={"symbol s" + i}>
              <Icon />
            </div>
            <div>
              <small>{label}</small>
              <div>
                <b>{n}</b> <small>{unit}</small>
                {i === 2 && unknown > 0 && <small> · 未知 {unknown} 场</small>}
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="columns">
        <section className="panel">
          <div className="row between">
            <h2>
              <Activity />
              Tier 分布
            </h2>
            <Link to="/tier">
              已排名 {ranked} / {entries.length} <ArrowRight />
            </Link>
          </div>
          {tiers.map((t) => {
            const n = entries.filter((e) => e.tier_id === t.id).length;
            return (
              <div key={t.id} className="bar row">
                <b style={{ background: t.color }}>{t.label}</b>
                <div>
                  <div
                    style={{
                      width: (n / Math.max(1, ranked)) * 100 + "%",
                      background: t.color,
                    }}
                  />
                </div>
                {n}
              </div>
            );
          })}
        </section>
        <section className="panel">
          <div className="row between">
            <h2>
              <Library />
              最近编辑
            </h2>
            <Link to="/lives">
              我的 Live <ArrowRight />
            </Link>
          </div>
          {events.slice(0, 5).map((e) => (
            <Link key={e.id} className="recent" to={"/lives/" + e.id}>
              <Poster live={e} />
              <div className="min-w-0">
                <strong className="block truncate">{e.title}</strong>
                <small>
                  {date(sessions.find((s) => s.event_id === e.id)!)}
                </small>
              </div>
              <ArrowUpRight />
            </Link>
          ))}
          {!events.length && (
            <div className="empty">
              <div className="symbol">
                <Ticket />
              </div>
              <h3>还没有演出记录</h3>
              <p>手动添加演出，或从文件和 Eventernote 导入</p>
              <button onClick={() => set("add")}>
                <Plus />
                添加第一场 Live
              </button>
            </div>
          )}
        </section>
      </div>
      {dialog === "add" && <Editor close={() => set("")} />}
      {dialog === "import" && <Importer close={() => set("")} />}
    </>
  );
}
function Settings() {
  const [busy, set] = useState(false);
  async function restore(f: File) {
    set(true);
    try {
      const j = await request("backup", f);
      if (
        confirm(
          "备份含 " +
            j.boards +
            " 个年度、" +
            j.events +
            " 个演出、" +
            j.sessions +
            " 个场次、" +
            j.images +
            " 张图片。将替换所有年度数据和媒体，是否继续？",
        )
      ) {
        await request("backup?confirm=" + j.digest, f);
        await load();
        toast("已恢复备份");
      }
    } catch (e) {
      report(e);
    } finally {
      set(false);
    }
  }
  return (
    <>
      <h1>设置</h1>
      <section className="panel space-y-5">
        <h2>
          <Settings2 />
          数据与备份
        </h2>
        <p>
          备份包含所有年份、榜单、场次、图片和视频链接。请在恢复前保存当前数据。文件上限
          256 MB。
        </p>
        <div className="row">
          <a className="btn primary" href={api + "backup"} download>
            <Download />
            下载完整备份
          </a>
          <label className="btn">
            <Upload />
            {busy ? "校验中…" : "预览并恢复"}
            <input
              type="file"
              hidden
              disabled={busy}
              accept=".json"
              onChange={(e) => {
                if (e.target.files?.[0]) restore(e.target.files[0]);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        <p>仅供本机个人使用。请确保拥有所上传和导出内容的使用权。</p>
      </section>
    </>
  );
}
class ErrorBoundary extends Component<
  { children: ReactNode; resetKey?: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey)
      this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section className="panel space-y-4 mt-5" role="alert">
        <h2>页面渲染出错</h2>
        <p>{this.state.error.message || "发生未知错误"}</p>
        <div className="row">
          <button
            className="primary"
            onClick={() => {
              this.setState({ error: null });
              window.location.assign("/");
            }}
          >
            返回首页
          </button>
          <button onClick={() => window.location.reload()}>刷新页面</button>
        </div>
      </section>
    );
  }
}
function App() {
  const { data, year, msg, busy, failed } = useArchive();
  const nav = useNavigate(),
    loc = useLocation();
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    const path = loc.pathname;
    window.scrollTo(
      0,
      path === "/tier" ? Number(sessionStorage.tierScroll || 0) : 0,
    );
  }, [loc.pathname, data?.board.year]);
  return (
    <>
      <header>
        <div className="wrap row">
          <Link className="brand" to="/">
            <AudioLines />
            Live<span>Archive</span>
          </Link>
          <nav>
            {["/", "/tier", "/lives", "/scores", "/settings"].map((v, i) => (
              <NavLink key={v} to={v}>
                {["首页", "年度 Tier", "我的 Live", "现场评分", "设置"][i]}
              </NavLink>
            ))}
          </nav>
          <select
            aria-label="年度"
            value={year}
            disabled={busy}
            onChange={(e) => {
              nav("/");
              load(+e.target.value);
            }}
          >
            {Array.from({ length: 301 }, (_, i) => (
              <option key={i} value={i + 1900}>
                {i + 1900} 年
              </option>
            ))}
          </select>
        </div>
      </header>
      <main key={year} className="wrap">
        <Progress />
        {failed ? (
          <button onClick={() => load()}>加载失败，点击重试</button>
        ) : !data ? (
          "正在打开年度档案…"
        ) : (
          <ErrorBoundary resetKey={loc.key}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/tier" element={<Board />} />
              <Route path="/scores" element={<Scores />} />
              <Route path="/lives" element={<LibraryPage />} />
              <Route path="/lives/:id" element={<DetailsPage />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={<Link to="/">返回首页</Link>} />
            </Routes>
          </ErrorBoundary>
        )}
      </main>
      {msg && (
        <output
          popover="manual"
          ref={(el) => {
            if (el && !el.matches(":popover-open")) el.showPopover();
          }}
        >
          {msg}
        </output>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </ErrorBoundary>,
);
