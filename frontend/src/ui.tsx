import { useRef, useEffect, type ReactNode } from "react";
import { X, Disc3, ImagePlus, Search } from "lucide-react";
import { asset, useArchive, type Live } from "./store";
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    // 连按 Esc 时浏览器会跳过 cancel 强制关闭，需在按键阶段拦下；
    // 焦点可能已落到 body，所以监听 document，只由最上层弹窗响应
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
      if ([...document.querySelectorAll("dialog[open]")].at(-1) !== el) return;
      e.preventDefault();
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      el.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="pad">
        <div className="row between mb-5">
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Poster({ live }: { live: Live }) {
  return live.poster_asset_id ? (
    <img
      className="poster"
      alt={live.title}
      src={asset(live.poster_asset_id)}
    />
  ) : (
    <div className="poster blank">
      <Disc3 size={32} />
      <strong>{live.title}</strong>
    </div>
  );
}
export function Images({
  add,
  multiple = false,
}: {
  add: (files: File[]) => void;
  multiple?: boolean;
}) {
  const send = (f: FileList) => {
    const list = Array.from(f).filter((i) => i.type.startsWith("image/"));
    if (list.length) add(multiple ? list : list.slice(0, 1));
  };
  return (
    <label
      className="drop row"
      tabIndex={0}
      onPaste={(e) => send(e.clipboardData.files)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        send(e.dataTransfer.files);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.querySelector("input")?.click();
      }}
    >
      <ImagePlus />
      上传、拖放或在此粘贴{multiple ? "歌单图片" : "海报"}
      <input
        hidden
        accept="image/png,image/jpeg,image/webp,image/gif"
        type="file"
        multiple={multiple}
        onChange={(e) => {
          if (e.target.files) send(e.target.files);
          e.target.value = "";
        }}
      />
    </label>
  );
}
export function Filters({
  q,
  query,
  p,
  project,
}: {
  q: string;
  query: (v: string) => void;
  p: string;
  project: (v: string) => void;
}) {
  const events = useArchive((s) => s.data!.events);
  return (
    <>
      <label className="search row">
        <Search />
        <input
          value={q}
          onChange={(e) => query(e.target.value)}
          placeholder="搜索名称或企划"
        />
      </label>
      <select
        aria-label="企划"
        value={p}
        onChange={(e) => project(e.target.value)}
      >
        <option value="">全部企划</option>
        {[...new Set(events.map((e) => e.project).filter(Boolean))].map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </>
  );
}
