import { create } from "zustand";
export type Live = {
  id: string;
  title: string;
  project: string;
  description: string;
  poster_asset_id: string | null;
  updated_at: string;
};
export type Session = {
  rating?: { mode: string; values: number[]; comment: string } | null;
  original_title?: string;
  original_poster?: string;
  id: string;
  event_id: string;
  event_date: string;
  day_label: string;
  display_label?: string;
  station?: string;
  venue: string;
  city: string;
  country: string;
  performers: string[];
  source_url: string;
  source_event_id: string | null;
  notes: string;
  setlist_text: string;
};
export type Entry = {
  id: string;
  event_id: string;
  tier_id: string | null;
  ids: string[];
};
export type Tier = { id: string; label: string; color: string };
export type Media = {
  id: string;
  session_id: string;
  kind: string;
  url: string;
  provider: string;
  title: string;
  notes: string;
  asset_id: string;
  category: string;
  position: number;
};
type SeriesDay = { ID: string; Title: string; Venue: string; Date: string };
export type Data = {
  suggestions: { Title: string; First: SeriesDay; Second: SeriesDay }[];
  events: Live[];
  sessions: Session[];
  entries: Entry[];
  tiers: Tier[];
  media: Media[];
  board: {
    revision: number;
    title: string;
    year: number;
    settings: Record<string, unknown>;
  };
};
export const api = "/api/v1/";
export const asset = (id: string) => api + "assets/" + id;
export async function request(path: string, body?: BodyInit) {
  const headers =
    typeof body === "string" || body instanceof Blob
      ? { "Content-Type": "application/json" }
      : undefined;
  const r = await fetch(
    api + path,
    body ? { method: "POST", headers, body } : {},
  );
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw Error(j?.error?.message || "请求失败 " + r.status);
  return j;
}
type State = {
  data?: Data;
  year: number;
  msg: string;
  busy: boolean;
  failed: boolean;
};
export const useArchive = create<State>(() => ({
  year: Number(localStorage.year) || 2026,
  msg: "",
  busy: false,
  failed: false,
}));
let timer: number;
export function toast(msg: string) {
  clearTimeout(timer);
  useArchive.setState({ msg });
  timer = window.setTimeout(() => useArchive.setState({ msg: "" }), 4200);
}
export function report(e: unknown) {
  toast(e instanceof Error ? e.message : String(e));
}
export async function load(year = useArchive.getState().year) {
  try {
    const data: Data = await request("boards/" + year);
    const titles = new Map(data.events.map((e) => [e.id, e.title]));
    const series = new Map<string, Session[]>();
    for (const s of data.sessions) {
      const title = (
        s.original_title ||
        titles.get(s.event_id) ||
        ""
      ).normalize("NFKC");
      s.display_label = sessionLabel(s.day_label, title);
      const city = s.city?.trim();
      if (!city) continue;
      if (
        /\btour\b|ツアー|巡[演回迴]|都道府県制覇|(?:東京|大阪|神奈川|香港|名古屋|横浜)(?:追加)?公演/i.test(
          title,
        ) ||
        title.includes(city + "公演") ||
        (city === "香港" && /\bin hong kong\b/i.test(title))
      )
        s.station = city;
      // Match otherwise identical tour names after removing station and sponsor text.
      const key = title
        .toLowerCase()
        .replace(/^.*\bpresents\s+|\s+supported by\b.*$/g, "")
        .replace(/(?:\bday\s*\.?\s*\d+|\d+日目)/g, "")
        .replace(
          /(?:\bin\s+)?\b(?:hong kong|osaka|tokyo|yokohama|nagoya)\b|(?:東京|大阪|神奈川|香港|横浜|名古屋)(?:追加)?公演/g,
          "",
        )
        .replaceAll(city.toLowerCase(), "")
        .replace(/[\s\p{P}]+/gu, "");
      if (key.length >= 6) {
        const group = series.get(key) ?? [];
        group.push(s);
        series.set(key, group);
      }
    }
    for (const group of series.values()) {
      if (new Set(group.map((s) => s.city.trim())).size > 1)
        for (const s of group) s.station = s.city.trim();
    }
    localStorage.year = year;
    useArchive.setState({ data, year, failed: false });
  } catch (e) {
    report(e);
    useArchive.setState({ failed: true });
  }
}
export async function save(op: string, args: object, quiet = false) {
  const { year, data, busy } = useArchive.getState();
  if (busy) {
    toast("正在保存，请稍后再试");
    return;
  }
  useArchive.setState({ busy: true });
  try {
    const result = await request(
      "boards/" + year + "/" + op,
      JSON.stringify({ ...args, Revision: data!.board.revision }),
    );
    await load();
    if (!quiet) toast("已保存");
    return result;
  } catch (e) {
    report(e);
    await load();
  } finally {
    useArchive.setState({ busy: false });
  }
}
export async function upload(f: File) {
  const fd = new FormData();
  fd.append("file", f);
  return (await request("assets", fd)).id as string;
}
export function filter(e: Live, q: string, project: string) {
  return (
    (!project || e.project === project) &&
    [e.title, e.project]
      .join(" ")
      .toLowerCase()
      .includes(q.trim().toLowerCase())
  );
}
export const date = (s: Session) =>
  [s.event_date, s.display_label, s.city, s.venue].filter(Boolean).join(" · ");

export function sessionBadge(group: Session[], separator = " / ") {
  const station = group[0]?.station;
  const labels = group.map((s) => s.display_label || "");
  if (
    station &&
    group.every((s) => s.station === station) &&
    labels.every((label) => !label.includes(station))
  ) {
    return [station, [...new Set(labels.filter(Boolean))].join(separator)]
      .filter(Boolean)
      .join(" · ");
  }
  return [
    ...new Set(
      group
        .map((s, i) =>
          [
            s.station && !labels[i].includes(s.station) ? s.station : "",
            labels[i],
          ]
            .filter(Boolean)
            .join(" · "),
        )
        .filter(Boolean),
    ),
  ].join(separator);
}

// Derive badges without changing the editable label or Eventernote title.
function sessionLabel(label: string, title: string) {
  const slot =
    /(?:昼|日|午)[场場]|昼(?:の部|公演|部)|夜(?:[场場]|の部|公演|部)|晚[场場]/;
  const explicit = (label || "").trim();
  const normalized = title.normalize("NFKC");
  const period = explicit.match(slot)?.[0] || normalized.match(slot)?.[0];
  const base = explicit.replace(slot, "").trim();
  const day = (base || normalized)
    .normalize("NFKC")
    .match(/(?:\bday\s*\.?\s*([0-9]+)(?!\d)|(\d+)日目)/i);
  const prefix =
    day && (!base || day[0] === base.normalize("NFKC"))
      ? "Day " + (day[1] || day[2])
      : base;
  return [prefix, period && (/^[夜晚]/.test(period) ? "夜场" : "昼场")]
    .filter(Boolean)
    .join(" ");
}
