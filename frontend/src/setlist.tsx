import { useState } from "react";
import { save, type Session } from "./store";
import { Modal } from "./ui";

function parseSetlist(raw: string) {
  let body = raw.replace(/\r\n?/g, "\n").trim();
  const source = body.match(/\n\n来源（([^\n]+)）\n([^\n]+(?:\n[^\n]+)*)$/);
  const links: URL[] = [];
  if (source) {
    try {
      for (const line of source[2].split("\n")) {
        const url = new URL(line);
        if (
          !["http:", "https:"].includes(url.protocol) ||
          url.username ||
          url.password ||
          /\s/.test(line)
        )
          throw new Error();
        links.push(url);
      }
      body = body.slice(0, source.index);
    } catch {
      // Keep unrecognized source blocks as plain text.
      links.length = 0;
    }
  }
  const warning = body.match(/^【歌单待补】[^\n]+(?=\n\n)/)?.[0];
  if (warning) body = body.slice(warning.length).trimStart();
  const memo = body.match(/\n\n核对说明：[^\n]+$/)?.[0];
  if (memo) body = body.slice(0, -memo.length);
  return {
    body,
    warning,
    memo: memo?.trim(),
    links,
    kind: links.length ? source?.[1] : undefined,
  };
}

export function Setlist({
  session: s,
  notes,
}: {
  session: Session;
  notes?: string;
}) {
  const [editing, edit] = useState(false);
  const [expanded, expand] = useState(false);
  const [feedback, notify] = useState("");
  const { body, warning, memo, links, kind } = parseSetlist(s.setlist_text);
  return (
    <div className="setlist space-y-3">
      <div className="row between">
        <h2>
          现场歌单{" "}
          <small
            style={{
              color: warning || kind === "部分记录" ? "#ffc484" : "#8bddc0",
            }}
          >
            {kind}
          </small>
        </h2>
        <div className="row">
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(body);
                notify("已复制曲目");
              } catch {
                notify("无法访问剪贴板，请手动选择曲目复制");
              }
            }}
          >
            复制曲目
          </button>
          <button onClick={() => edit(true)}>编辑歌单</button>
        </div>
      </div>
      <div className="row text-sm muted">
        <strong style={{ color: "var(--accent)" }}>
          {s.event_date.slice(0, 10)}
        </strong>
        {s.venue}
      </div>
      {feedback && <small role="status">{feedback}</small>}
      {warning && <p style={{ color: "#ffc484" }}>{warning}</p>}
      <pre tabIndex={0} className={expanded ? "" : "max-h-96 overflow-y-auto"}>
        {body}
      </pre>
      {body.split("\n").length > 13 && (
        <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? "收起曲目" : "展开全部"}
        </button>
      )}
      {memo && <p className="muted text-sm">{memo}</p>}
      {!!links.length && (
        <div className="row text-sm">
          来源
          {links.map((url, i) => (
            <a key={i} href={url.href} target="_blank" rel="noreferrer">
              {i + 1}. {url.hostname}
            </a>
          ))}
        </div>
      )}
      {editing && (
        <Modal title="编辑歌单" close={() => edit(false)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const value = String(
                new FormData(e.currentTarget).get("setlist_text") ?? "",
              );
              if (!value.trim() && !confirm("清空文字歌单并恢复图片上传？"))
                return;
              if (
                await save("notes", {
                  SessionID: s.id,
                  notes: notes ?? s.notes,
                  setlist_text: value.trim() ? value : "",
                })
              ) {
                notify("");
                edit(false);
              }
            }}
          >
            <label>
              文字歌单
              <textarea
                style={{ height: "50vh" }}
                name="setlist_text"
                defaultValue={s.setlist_text}
              />
            </label>
            <button className="primary mt-3">保存歌单</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
