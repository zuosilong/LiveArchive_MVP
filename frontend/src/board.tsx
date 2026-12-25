import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  pointerWithin,
  DragOverlay,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { toBlob } from "html-to-image";
import {
  Download,
  SlidersHorizontal,
  GripVertical,
  ArrowUp,
  ArrowDown,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  useArchive,
  sessionBadge,
  filter,
  save,
  toast,
  report,
  type Tier,
  type Entry,
} from "./store";
import { Modal, Poster, Filters } from "./ui";
import { Details } from "./details";
const pool = { id: "", color: "#a5a6b8", label: "未排名" };
function Drop({ tier, children }: { tier: Tier; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: tier.id || "pool" });
  return (
    <div ref={setNodeRef} className={"tier " + (isOver ? "over" : "")}>
      <strong style={{ background: tier.color }}>{tier.label}</strong>
      <div className="cards">{children}</div>
    </div>
  );
}
function Drag({
  id,
  children,
  selected,
  canInsert = true,
  click,
  open,
}: {
  id: string;
  selected: boolean;
  canInsert?: boolean;
  children: ReactNode;
  click: () => void;
  open: () => void;
}) {
  const d = useDraggable({ id }),
    drop = useDroppable({ id: "at-" + id });
  return (
    <div
      ref={drop.setNodeRef}
      className={canInsert && drop.isOver ? "insert" : ""}
    >
      <button
        ref={d.setNodeRef}
        {...d.attributes}
        {...d.listeners}
        className={
          "drag " +
          (selected ? "selected " : "") +
          (d.isDragging ? "faded" : "")
        }
        onClick={click}
        onDoubleClick={open}
      >
        {children}
      </button>
    </div>
  );
}
export function Board() {
  const data = useArchive((s) => s.data!);
  const { entries, events, sessions, tiers, board } = data;
  const [q, query] = useState(""),
    [p, project] = useState(""),
    [chosen, choose] = useState(""),
    [dialog, set] = useState(""),
    [moving, move] = useState(""),
    [target, group] = useState(""),
    [merge, mark] = useState<string[]>([]);
  const [info, mode] = useState(board.settings.info === true),
    [day, days] = useState(board.settings.day !== false);
  const [title, name] = useState(board.title),
    [size, resize] = useState(146),
    [bg, paint] = useState("#15151e"),
    [dates, showDate] = useState(true),
    [empty, hide] = useState(false),
    [include, unranked] = useState(false),
    [filtered, subset] = useState(false),
    [ratio, zoom] = useState(2),
    [busy, wait] = useState(false);
  const output = useRef<HTMLDivElement>(null),
    lastDrag = useRef(0);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 7 } }),
  );
  const levels = [...tiers, pool];
  const live = (e: Entry) => events.find((l) => l.id === e.event_id)!;
  const session = (id: string) => sessions.find((s) => s.id === id)!;
  const visible = (e: Entry) => filter(live(e), q, p);
  const current = entries.find((e) => e.id === chosen);
  const active = entries.find((e) => e.id === moving);
  useEffect(() => {
    if (!current) {
      if (chosen) choose("");
      if (dialog === "details" || dialog === "merge") set("");
    }
  }, [current, chosen, dialog]);
  const groups = levels.map((l) => ({
    tierId: l.id,
    entryIds: entries
      .filter((e) => (e.tier_id || "") === l.id)
      .map((e) => e.id),
  }));
  const byID = (id: string) => entries.find((e) => e.id === id)!;
  function card(e: Entry, exp = false) {
    const l = live(e),
      s = session(e.ids[0]),
      label =
        sessionBadge(e.ids.map(session), " + ") ||
        (e.ids.length > 1 ? e.ids.length + " 场" : "");
    return (
      <div
        title={[s.original_title || l.title, s.event_date, s.city, s.venue]
          .filter(Boolean)
          .join(" · ")}
        className={"card " + (info ? "info" : "")}
        style={{ width: exp ? size : info ? 144 : 102 }}
      >
        <div className="relative">
          <Poster
            live={{
              ...l,
              poster_asset_id: s.original_poster || l.poster_asset_id,
            }}
          />
          {day && label && <span>{label}</span>}
        </div>
        {info && <strong>{l.title}</strong>}
        {(exp ? dates : info) && <small>{s.event_date}</small>}
        {info && <small>{[s.city, s.venue].filter(Boolean).join(" · ")}</small>}
      </div>
    );
  }
  function reorder(id: string, l: string, index?: number) {
    const order = structuredClone(groups);
    const src = order.find((g) => g.entryIds.includes(id))!,
      dst = order.find((g) => g.tierId === l)!;
    src.entryIds.splice(src.entryIds.indexOf(id), 1);
    dst.entryIds.splice(index ?? dst.entryIds.length, 0, id);
    save("order", { groups: order });
  }
  function end({ active, over }: DragEndEvent) {
    move("");
    lastDrag.current = Date.now();
    if (!over) return;
    const id = String(active.id),
      key = String(over.id);
    if (key.startsWith("at-")) {
      const next = key.slice(3);
      if (id === next) return;
      const src = groups.find((g) => g.entryIds.includes(id))!;
      const g = groups.find((g) => g.entryIds.includes(next))!;
      const from = src.entryIds.indexOf(id);
      let to = g.entryIds.indexOf(next);
      if (src.tierId === g.tierId && from < to) to -= 1;
      if (src.tierId === g.tierId && from === to) return;
      reorder(id, g.tierId, to);
    } else reorder(id, key === "pool" ? "" : key);
  }
  function pick(e: Entry, open = false) {
    if (Date.now() - lastDrag.current < 250) return;
    choose(e.id);
    mark([]);
    group("");
    if (open) set("details");
    else if (dialog === "details" || dialog === "merge") set("");
  }
  function prefs(i: boolean, d: boolean, t = title) {
    mode(i);
    days(d);
    save(
      "settings",
      { title: t, settings: JSON.stringify({ info: i, day: d }) },
      true,
    );
  }
  async function download() {
    wait(true);
    try {
      const el = output.current!;
      await document.fonts.ready;
      for (const img of el.querySelectorAll("img")) {
        try {
          await img.decode();
        } catch {
          if (!confirm("图片加载失败，是否以文字占位继续？")) return;
          const div = document.createElement("div");
          div.className = "poster blank";
          div.innerText = img.alt;
          img.replaceWith(div);
        }
      }
      const w = el.offsetWidth * ratio,
        h = el.offsetHeight * ratio;
      if (w * h > 90000000 || h > 30000)
        throw Error("画布过大，请缩小卡片或倍率，或筛选后导出");
      if (w * h > 45000000 && !confirm("画布较大，可能耗费较多内存，继续？"))
        return;
      const blob = await toBlob(el, {
        pixelRatio: ratio,
        skipFonts: true,
        skipAutoScale: true,
      });
      if (!blob) throw Error("生成失败，请减小画布");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = title + ".png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      prefs(info, day);
      set("");
      toast("已生成 PNG");
    } catch (e) {
      report(e);
    } finally {
      wait(false);
    }
  }
  const row = current && groups.find((g) => g.entryIds.includes(chosen))!,
    visibleIds = row?.entryIds.filter((id) => visible(byID(id))) ?? [],
    visIdx = visibleIds.indexOf(chosen);
  return (
    <>
      <div className="row between mb-5">
        <h1>年度 Tier</h1>
        <div className="row">
          <button onClick={() => set("levels")}>
            <SlidersHorizontal />
            管理等级
          </button>
          <button
            className="primary"
            onClick={() => {
              subset(false);
              set("export");
            }}
          >
            <Download />
            导出 PNG
          </button>
        </div>
      </div>
      <div className="row mb-5">
        <Filters {...{ q, query, p, project }} />
        <div className="row switch">
          <button
            className={!info ? "active" : ""}
            onClick={() => prefs(false, day)}
          >
            海报
          </button>
          <button
            className={info ? "active" : ""}
            onClick={() => prefs(true, day)}
          >
            信息卡片
          </button>
        </div>
        <label className="row">
          <input
            type="checkbox"
            checked={day}
            onChange={() => prefs(info, !day)}
          />
          场次角标
        </label>
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={(e) => move(String(e.active.id))}
        onDragEnd={end}
        onDragCancel={() => move("")}
      >
        <div className="board">
          {levels.map((l, i) => (
            <Drop tier={l} key={l.id}>
              {groups[i].entryIds
                .map(byID)
                .filter(visible)
                .map((e) => (
                  <Drag
                    key={e.id}
                    id={e.id}
                    selected={chosen === e.id}
                    canInsert={
                      !moving ||
                      groups[i].entryIds[
                        groups[i].entryIds.indexOf(e.id) - 1
                      ] !== moving
                    }
                    click={() => pick(e)}
                    open={() => pick(e, true)}
                  >
                    {card(e)}
                  </Drag>
                ))}
              {!l.id && !entries.length && (
                <Link to="/lives">
                  <Plus />
                  从演出库添加 Live
                </Link>
              )}
            </Drop>
          ))}
        </div>
        <DragOverlay dropAnimation={null}>{active && card(active)}</DragOverlay>
      </DndContext>
      <p className="row mt-4">
        <GripVertical />
        拖动排序 · 选中后可移动或合并 · 双击预览详情
      </p>
      {current && row && visible(current) && (
        <div className="quick panel row">
          <strong className="truncate max-w-56">{live(current).title}</strong>
          <select
            aria-label="移动到等级"
            value={row.tierId}
            onChange={(e) => reorder(chosen, e.target.value)}
          >
            {levels.map((l) => (
              <option value={l.id} key={l.id}>
                {l.label}
              </option>
            ))}
          </select>
          <button
            disabled={visIdx <= 0}
            onClick={() =>
              reorder(
                chosen,
                row.tierId,
                row.entryIds.indexOf(visibleIds[visIdx - 1]),
              )
            }
          >
            前移
          </button>
          <button
            disabled={visIdx < 0 || visIdx >= visibleIds.length - 1}
            onClick={() =>
              reorder(
                chosen,
                row.tierId,
                row.entryIds.indexOf(visibleIds[visIdx + 1]),
              )
            }
          >
            后移
          </button>
          <button onClick={() => set("details")}>预览</button>
          <Link
            className="btn primary"
            state={{ tier: true }}
            to={"/lives/" + current.event_id + "?session=" + current.ids[0]}
            onClick={() => (sessionStorage.tierScroll = window.scrollY)}
          >
            详情
          </Link>
          {current.ids.length > 1 && (
            <button onClick={() => save("split", { id: chosen })}>拆分</button>
          )}
          {entries.some(
            (e) => e.event_id === current.event_id && e !== current,
          ) && <button onClick={() => set("merge")}>合并</button>}
          <button aria-label="取消选择" onClick={() => choose("")}>
            <X />
          </button>
        </div>
      )}
      {dialog === "details" && current && (
        <Modal wide title="演出详情" close={() => set("")}>
          <Details id={current.event_id} initial={current.ids[0]} />
        </Modal>
      )}
      {dialog === "merge" && current && (
        <Modal title="合并同一演出的场次" close={() => set("")}>
          <div className="space-y-4">
            {entries
              .filter((e) => e.event_id === current.event_id)
              .map((e) => (
                <label key={e.id} className="row">
                  <input
                    type="checkbox"
                    disabled={e === current}
                    checked={e === current || merge.includes(e.id)}
                    onChange={(v) =>
                      mark(
                        v.target.checked
                          ? [...merge, e.id]
                          : merge.filter((id) => id !== e.id),
                      )
                    }
                  />
                  {e.ids
                    .map(
                      (id) =>
                        session(id).event_date +
                        " " +
                        sessionBadge([session(id)]),
                    )
                    .join(" / ")}{" "}
                  · {tiers.find((l) => l.id === e.tier_id)?.label || "未排名"}
                </label>
              ))}
            {merge.some((id) => byID(id)?.tier_id !== current.tier_id) && (
              <select value={target} onChange={(e) => group(e.target.value)}>
                <option value="">选择目标等级</option>
                {levels.map((l) => (
                  <option key={l.id} value={l.id || "pool"}>
                    {l.label}
                  </option>
                ))}
              </select>
            )}
            <button
              className="primary"
              disabled={!merge.length}
              onClick={async () => {
                if (await save("merge", { ids: [chosen, ...merge], target })) {
                  mark([]);
                  set("");
                  choose("");
                }
              }}
            >
              确认合并
            </button>
          </div>
        </Modal>
      )}
      {dialog === "levels" && (
        <Modal title="管理等级" close={() => set("")}>
          {[...tiers, { id: "", label: "", color: "#a192ff" }].map((l, i) => (
            <form
              className="level row mb-3"
              key={l.id}
              onSubmit={async (e) => {
                e.preventDefault();
                const f = e.currentTarget;
                if (
                  (await save("tier", {
                    id: l.id,
                    ...Object.fromEntries(new FormData(f)),
                  })) &&
                  !l.id
                )
                  f.reset();
              }}
            >
              <input type="color" name="color" defaultValue={l.color} />
              <input
                aria-label="等级名称"
                name="label"
                placeholder="新等级"
                defaultValue={l.label}
                maxLength={10}
                required
              />
              <button>{l.id ? "保存" : "添加"}</button>
              {l.id && (
                <>
                  {[-1, 1].map((d) => (
                    <button
                      type="button"
                      key={d}
                      aria-label={d < 0 ? "上移" : "下移"}
                      disabled={!tiers[i + d]}
                      onClick={() =>
                        save("order", { groups: arrayMove(groups, i, i + d) })
                      }
                    >
                      {d < 0 ? <ArrowUp /> : <ArrowDown />}
                    </button>
                  ))}
                  <button
                    type="button"
                    aria-label="删除等级"
                    onClick={() =>
                      confirm("删除等级并将其中所有条目移回未排名池？") &&
                      save("dropTier", { id: l.id })
                    }
                  >
                    <Trash2 />
                  </button>
                </>
              )}
            </form>
          ))}
        </Modal>
      )}
      {dialog === "export" && (
        <Modal
          title="导出高清榜单"
          close={() => {
            if (!busy) set("");
          }}
        >
          <div className="form">
            <label className="full">
              标题
              <input value={title} onChange={(e) => name(e.target.value)} />
            </label>
            <label>
              背景色
              <input
                type="color"
                value={bg}
                onChange={(e) => paint(e.target.value)}
              />
            </label>
            <label>
              卡片宽度 {size}px
              <input
                type="range"
                min={96}
                max={260}
                value={size}
                onChange={(e) => resize(+e.target.value)}
              />
            </label>
            <label>
              像素倍率
              <select value={ratio} onChange={(e) => zoom(+e.target.value)}>
                <option value="2">2x</option>
                <option value="3">3x</option>
              </select>
            </label>
            <label className="row">
              <input
                type="checkbox"
                checked={dates}
                onChange={() => showDate(!dates)}
              />
              显示日期
            </label>
            <label className="row">
              <input
                type="checkbox"
                checked={empty}
                onChange={() => hide(!empty)}
              />
              隐藏空等级
            </label>
            <label className="row">
              <input
                type="checkbox"
                checked={include}
                onChange={() => unranked(!include)}
              />
              包含未排名
            </label>
            <label className="row">
              <input
                type="checkbox"
                checked={filtered}
                onChange={() => subset(!filtered)}
              />
              仅导出筛选结果
            </label>
            <button
              className="primary"
              disabled={busy || !title.trim()}
              onClick={download}
            >
              {busy ? "生成中…" : "下载 PNG"}
            </button>
          </div>
        </Modal>
      )}
      {dialog === "export" && (
        <div className="offscreen" aria-hidden>
          <div
            ref={output}
            className="export"
            style={{
              background: bg,
              color:
                parseInt(bg.slice(1, 3), 16) * 0.3 +
                  parseInt(bg.slice(3, 5), 16) * 0.59 +
                  parseInt(bg.slice(5), 16) * 0.11 >
                145
                  ? "#101014"
                  : "white",
            }}
          >
            <h1>{title}</h1>
            {levels.map((l, i) => {
              const items = groups[i].entryIds
                .map(byID)
                .filter((e) => !filtered || visible(e));
              if ((!l.id && !include) || (empty && !items.length)) return null;
              return (
                <div key={l.id} className="tier">
                  <strong style={{ background: l.color }}>{l.label}</strong>
                  <div className="cards">
                    {items.map((e) => (
                      <div key={e.id}>{card(e, true)}</div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
