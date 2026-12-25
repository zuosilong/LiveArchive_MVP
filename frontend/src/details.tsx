import { useEffect, useState, useRef } from "react";
import { Setlist } from "./setlist";
import { RateButton } from "./scores";
import {
  useParams,
  useSearchParams,
  Link,
  useNavigate,
  useLocation,
} from "react-router-dom";
import {
  ArrowLeft,
  Plus,
  ZoomIn,
  ZoomOut,
  Maximize,
  Play,
  ExternalLink,
  Trash2,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import {
  save,
  asset,
  upload,
  useArchive,
  sessionBadge,
  report,
  date,
  type Session,
  type Media,
} from "./store";
import { Poster, Images, Modal } from "./ui";
import { Editor } from "./library";
export function DetailsPage() {
  const { id } = useParams(),
    [params, set] = useSearchParams(),
    nav = useNavigate(),
    loc = useLocation();
  return (
    <>
      <button
        className="mb-5"
        onClick={() => (loc.state?.tier ? nav(-1) : nav("/lives"))}
      >
        <ArrowLeft />
        返回{loc.state?.tier ? "榜单" : "演出库"}
      </button>
      <Details
        id={id!}
        initial={params.get("session") || ""}
        change={(s) => set({ session: s }, { replace: true, state: loc.state })}
      />
    </>
  );
}
export function Details({
  id,
  initial,
  change,
}: {
  id: string;
  initial: string;
  change?: (s: string) => void;
}) {
  const { events, sessions, tiers, entries, media } = useArchive(
    (s) => s.data!,
  );
  const live = events.find((e) => e.id === id);
  const list = sessions.filter((s) => s.event_id === id);
  const [selected, select] = useState(initial),
    [dialog, set] = useState(""),
    [target, group] = useState("");
  if (!live || !list.length)
    return <Link to="/lives">该年度无此演出，返回演出库</Link>;
  const s = list.find((s) => s.id === selected) || list[0];
  const entry = entries.find((e) => e.ids.includes(s.id))!;
  const level = tiers.find((t) => t.id === entry.tier_id);
  function choose(v: string) {
    select(v);
    change?.(v);
  }
  async function remove(all: boolean) {
    const ids = all ? list.map((l) => l.id) : [s.id];
    if (
      confirm(
        "将删除本年度 " +
          ids.length +
          " 场演出及对应的 " +
          media.filter((m) => ids.includes(m.session_id)).length +
          " 项媒体、感想与排名。确定删除？",
      )
    )
      await save(all ? "delete" : "remove", { SessionID: s.id });
  }
  return (
    <>
      <div className="row mb-4">
        {list.length > 1 && (
          <button
            className={dialog === "all" ? "active" : ""}
            onClick={() => set("all")}
          >
            合并概览
          </button>
        )}
        {list.map((v, i) => (
          <button
            key={v.id}
            className={s === v ? "active" : ""}
            onClick={() => choose(v.id)}
          >
            {sessionBadge([v]) || "场次 " + (i + 1)} · {v.event_date.slice(5)}
          </button>
        ))}
        <button onClick={() => set("add")}>
          <Plus />
          新增场次
        </button>
      </div>
      <section className="panel head">
        <Poster
          live={{
            ...live,
            poster_asset_id: s.original_poster || live.poster_asset_id,
          }}
        />
        <div className="space-y-3 min-w-0">
          <div className="row">
            <b className="badge" style={{ background: level?.color || "#ccc" }}>
              {level?.label || "未排名"}
            </b>
            {live.project}
            <RateButton
              key={s.id}
              session={s}
              title={s.original_title || live.title}
            />
          </div>
          <h2>{live.title}</h2>
          {s.original_title && s.original_title !== live.title && (
            <p>{s.original_title}</p>
          )}
          <p>{[date(s), s.country].filter(Boolean).join(" · ")}</p>
          <p>{s.performers?.join(" / ")}</p>
          <p>{live.description}</p>
          <div className="row">
            {s.source_url && (
              <a target="_blank" rel="noreferrer" href={s.source_url}>
                原始链接
                <ExternalLink />
              </a>
            )}
            <button onClick={() => set("edit")}>编辑</button>
            <button onClick={() => set("group")}>调整归组</button>
            <button onClick={() => remove(false)}>删除场次</button>
            {list.length > 1 && (
              <button onClick={() => remove(true)}>删除演出</button>
            )}
          </div>
        </div>
      </section>
      <SessionBody key={s.id} s={s} />
      {(dialog === "add" || dialog === "edit") && (
        <Editor
          live={live}
          s={dialog === "edit" ? s : undefined}
          close={() => set("")}
        />
      )}
      {dialog === "all" && (
        <Modal title="合并概览" close={() => set("")}>
          {list.map((x) => (
            <section className="panel mb-2" key={x.id}>
              <h3>{date(x)}</h3>
              <p>{x.notes}</p>
              <button
                onClick={() => {
                  choose(x.id);
                  set("");
                }}
              >
                查看 {media.filter((m) => m.session_id === x.id).length} 项媒体
              </button>
            </section>
          ))}
        </Modal>
      )}
      {dialog === "group" && (
        <Modal title="调整本场归组" close={() => set("")}>
          {entry.ids.length > 1 ? (
            <>
              <p>该场次在合并条目中，请先拆分。排名将被保留。</p>
              <button onClick={() => save("split", { id: entry.id })}>
                拆分
              </button>
            </>
          ) : (
            <div className="space-y-4">
              <p>
                本场的歌单、视频与感想会一起移动。若原演出没有其他场次，将移除空演出。
              </p>
              <select value={target} onChange={(e) => group(e.target.value)}>
                <option value="">独立为新演出</option>
                {events
                  .filter((e) => e !== live)
                  .map((e) => (
                    <option value={e.id} key={e.id}>
                      {e.title}
                    </option>
                  ))}
              </select>
              <button
                onClick={async () => {
                  if (
                    await save("regroup", {
                      SessionID: s.id,
                      EventID: target,
                      Title: s.original_title || live.title,
                      Description: live.description,
                      Project: live.project,
                      Poster: s.original_poster || live.poster_asset_id,
                    })
                  )
                    set("");
                }}
              >
                确认移动
              </button>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
function Player({ url }: { url: string }) {
  const u = new URL(url);
  const h = u.hostname.replace(/^(www|m)\./, "");
  const yt =
    h === "youtu.be"
      ? u.pathname.slice(1)
      : h === "youtube.com"
        ? u.pathname === "/watch"
          ? u.searchParams.get("v")
          : u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)$/)?.[1]
        : "";
  const bv =
    h === "bilibili.com"
      ? u.pathname.match(/^\/video\/(BV[A-Za-z0-9]{10})\/?$/)?.[1]
      : null;
  const embed =
    yt && /^[\w-]{11}$/.test(yt)
      ? "https://www.youtube-nocookie.com/embed/" + yt
      : bv
        ? "https://player.bilibili.com/player.html?autoplay=0&bvid=" + bv
        : "";
  return (
    <>
      {embed ? (
        <iframe title="视频播放器" allowFullScreen src={embed} />
      ) : /\.(mp4|webm)$/i.test(u.pathname) ? (
        <video controls preload="none" src={url} />
      ) : (
        <p>此来源仅支持外链播放</p>
      )}
      <a className="original" href={url} target="_blank" rel="noreferrer">
        <ExternalLink />
        打开原页面
      </a>
    </>
  );
}
function SessionBody({ s }: { s: Session }) {
  const hasText = Boolean(s.setlist_text?.trim());
  const media = useArchive((state) => state.data!.media).filter(
    (m) => m.session_id === s.id,
  );
  const videos = media.filter((m) => m.kind === "video"),
    images = media.filter((m) => m.kind === "setlist_image");
  const [vid, play] = useState(""),
    [img, show] = useState(""),
    [zoom, scale] = useState(1),
    [editing, edit] = useState<Media | null | undefined>(),
    [busy, wait] = useState(false),
    [notes, setNotes] = useState(s.notes);
  // 仅在用户没改过时跟随服务器内容，避免刷新数据盖掉草稿
  const synced = useRef(s.notes);
  useEffect(() => {
    const prev = synced.current;
    synced.current = s.notes;
    setNotes((cur) => (cur === prev ? s.notes : cur));
  }, [s.notes]);
  const v = videos.find((x) => x.id === vid) || videos[0],
    pic = images.find((x) => x.id === img) || images[0];
  const box = useRef<HTMLDivElement>(null);
  const action = (op: string, args: object) =>
    save(op, { SessionID: s.id, ...args });
  async function add(files: File[]) {
    wait(true);
    try {
      for (const f of files) {
        if (
          !(await action("media", {
            kind: "setlist_image",
            asset: await upload(f),
          }))
        )
          break;
      }
    } catch (e) {
      report(e);
    } finally {
      wait(false);
    }
  }
  const del = (m: Media) =>
    confirm("删除此项媒体？") && action("removeMedia", { id: m.id });
  return (
    <>
      <div className="columns mt-5">
        <section className="panel space-y-4">
          <div className="row between">
            <h2>现场视频</h2>
            <button onClick={() => edit(null)}>
              <Plus />
              添加视频
            </button>
          </div>
          <div className="player">{v ? <Player url={v.url} /> : <Play />}</div>
          {videos.map((m) => (
            <div className="row" key={m.id}>
              <button
                className={"grow min-w-0 " + (v === m ? "active" : "")}
                onClick={() => play(m.id)}
              >
                {m.category} {m.title || m.provider}
              </button>
              <button onClick={() => edit(m)}>编辑</button>
              <button aria-label="删除视频" onClick={() => del(m)}>
                <Trash2 />
              </button>
            </div>
          ))}
          <p>{v?.notes}</p>
        </section>
        <section className="panel space-y-4">
          {hasText ? <Setlist session={s} notes={notes} /> : <h2>现场歌单</h2>}
          {pic && (
            <details open={!hasText} className="space-y-4">
              <summary hidden={!hasText} className="cursor-pointer">
                查看歌单图片（{images.length}）
              </summary>
              <div ref={box} className="viewer">
                <div className="row">
                  <button
                    aria-label="缩小"
                    onClick={() => scale(Math.max(0.5, zoom - 0.25))}
                  >
                    <ZoomOut />
                  </button>
                  <button
                    aria-label="放大"
                    onClick={() => scale(Math.min(5, zoom + 0.25))}
                  >
                    <ZoomIn />
                  </button>
                  <button
                    aria-label="全屏"
                    onClick={() =>
                      document.fullscreenElement
                        ? document.exitFullscreen()
                        : box.current?.requestFullscreen().catch(report)
                    }
                  >
                    <Maximize />
                  </button>
                </div>
                <div className="canvas">
                  <img
                    style={{ width: zoom * 100 + "%" }}
                    src={asset(pic.asset_id)}
                  />
                </div>
              </div>
              <div className="row">
                {images.map((m) => (
                  <button
                    key={m.id}
                    className={pic === m ? "active" : ""}
                    onClick={() => {
                      show(m.id);
                      scale(1);
                    }}
                  >
                    <img className="thumb" src={asset(m.asset_id)} />
                  </button>
                ))}
              </div>
              <p>{pic.notes}</p>
              <div className="row">
                {[-1, 1].map((d) => (
                  <button
                    key={d}
                    aria-label={d < 0 ? "前移" : "后移"}
                    disabled={!images[pic.position + d]}
                    onClick={() =>
                      action("moveMedia", {
                        id: pic.id,
                        position: pic.position * 2 + d * 3,
                      })
                    }
                  >
                    {d < 0 ? <ChevronLeft /> : <ChevronRight />}
                  </button>
                ))}
                <button onClick={() => edit(pic)}>图片备注</button>
                <button onClick={() => del(pic)}>删除图片</button>
              </div>
            </details>
          )}
          {!hasText && (busy ? "上传中…" : <Images multiple add={add} />)}
        </section>
      </div>
      <form
        className="panel mt-5"
        onSubmit={(e) => {
          e.preventDefault();
          action("notes", {
            setlist_text: s.setlist_text,
            ...Object.fromEntries(new FormData(e.currentTarget)),
          });
        }}
      >
        <div className={hasText ? "" : "columns"}>
          <label>
            个人感想
            <textarea
              name="notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>
          {!hasText && (
            <label>
              文字歌单
              <textarea name="setlist_text" defaultValue={s.setlist_text} />
            </label>
          )}
        </div>
        <button className="primary mt-3">
          {hasText ? "保存感想" : "保存感想和歌单"}
        </button>
      </form>
      {editing !== undefined && (
        <Modal
          close={() => edit(undefined)}
          title={editing ? "编辑媒体" : "添加视频"}
        >
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await action("media", {
                  ...Object.fromEntries(new FormData(e.currentTarget)),
                  kind: editing?.kind || "video",
                  asset: editing?.asset_id,
                  id: editing?.id,
                })
              )
                edit(undefined);
            }}
          >
            {!editing?.asset_id && (
              <>
                <label>
                  视频链接
                  <input
                    name="url"
                    required
                    type="url"
                    placeholder="YouTube / Bilibili / MP4 / WebM / 其他外链"
                    defaultValue={editing?.url}
                  />
                </label>
                <label>
                  标题
                  <input name="title" defaultValue={editing?.title} />
                </label>
                <label>
                  分类
                  <input name="category" defaultValue={editing?.category} />
                </label>
              </>
            )}
            <label>
              备注
              <textarea name="notes" defaultValue={editing?.notes} />
            </label>
            <button className="primary">保存</button>
          </form>
        </Modal>
      )}
    </>
  );
}
