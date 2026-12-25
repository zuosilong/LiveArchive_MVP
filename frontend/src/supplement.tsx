import { useState } from "react";
import { Layers, RefreshCw } from "lucide-react";
import { useArchive, save, request, toast, load, type Data } from "./store";
import { Modal } from "./ui";
import { create } from "zustand";
const progress = create<{ status: string }>(() => ({ status: "" }));
let stop = false;
function pending(d: Data) {
  return d.sessions.filter(
    (s) =>
      s.source_event_id &&
      s.source_url &&
      (!s.city ||
        !s.venue ||
        !d.events.find((e) => e.id === s.event_id)?.poster_asset_id),
  );
}
export async function supplement() {
  const d = useArchive.getState().data;
  if (!d || progress.getState().status) return;
  const list = pending(d);
  if (!list.length) return;
  stop = false;
  let failed = 0,
    done = 0;
  for (const s of list) {
    if (stop) break;
    progress.setState({
      status: "正在补全海报和地点 · " + (done + 1) + " / " + list.length,
    });
    try {
      await request("sessions/" + s.id + "/enrich", "{}");
      // Each enriched session bumps the board revision, so refresh before the next edit.
      if (useArchive.getState().year === d.board.year) await load();
    } catch {
      failed++;
    }
    done++;
  }
  if (useArchive.getState().year === d.board.year) await load();
  progress.setState({ status: "" });
  const updated = useArchive.getState().data;
  const left =
    updated?.board.year === d.board.year
      ? "，仍有 " + pending(updated).length + " 场缺少图片或地点"
      : "";
  toast("已检查 " + done + " 场，失败 " + failed + " 场" + left);
}
export function Progress() {
  const { status } = progress();
  return status ? (
    <div className="row mb-4">
      <RefreshCw className="animate-spin" />
      {status}
      <button
        onClick={() => {
          stop = true;
        }}
      >
        本场后停止
      </button>
    </div>
  ) : null;
}
export function Supplement() {
  const d = useArchive((s) => s.data!);
  const { status } = progress();
  const [ids, set] = useState<string[] | null>(null);
  const list = pending(d),
    pairs = d.suggestions || [];
  return (
    <>
      {list.length > 0 && (
        <button disabled={!!status} onClick={supplement}>
          <RefreshCw />
          补全海报和地点 ({list.length})
        </button>
      )}
      {pairs.length > 0 && (
        <button onClick={() => set(pairs.map((p) => p.First.ID))}>
          <Layers />
          多日归组 ({pairs.length})
        </button>
      )}
      {ids && (
        <Modal title="核对多日演出" close={() => set(null)}>
          <p>
            仅归入同一演出。榜单继续分开排名，每天的原名、海报和个人记录都会保留。
          </p>
          {pairs.map(({ First, Second, Title }) => (
            <label key={First.ID} className="series">
              <input
                type="checkbox"
                checked={ids.includes(First.ID)}
                onChange={(e) =>
                  set(
                    e.target.checked
                      ? [...ids, First.ID]
                      : ids.filter((id) => id !== First.ID),
                  )
                }
              />
              <div>
                <strong>{Title}</strong>
                <p>{First.Venue}</p>
                <small>
                  {First.Date} · {First.Title}
                  <br />
                  {Second.Date} · {Second.Title}
                </small>
              </div>
            </label>
          ))}
          <button
            className="primary mt-4"
            disabled={!ids.length}
            onClick={async () => {
              if (await save("series", { ids })) set(null);
            }}
          >
            确认归组 {ids.length} 对
          </button>
        </Modal>
      )}
    </>
  );
}
