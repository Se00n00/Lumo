/**
 * Chat citations and attachments: compact numbered source pills for agent
 * replies plus preview cards for user attachments, extracted from text.
 *
 * Contract: pure presentation + bounded metadata fetches through api/files.
 * Also owns the plain-text <attachments> context block embedded in user turns
 * so history reloads restore attachment cards and the agent sees real paths.
 */
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { JSX } from "solid-js";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import {
  fetchFileMeta,
  fileRawUrl,
  type ArtifactKind,
  type AttachmentRef,
  type CsvPreview,
  type FileMeta,
  type TextPreview,
} from "../api/files.js";
import { Markdown } from "./markdown.js";

const META_CACHE = new Map<string, { meta: FileMeta | null; at: number }>();
const META_TTL_MS = 4000;
const META_VERSION = createSignal(0);
const ATTACH_HEAD = "<attachments>";
const ATTACH_TAIL = "</attachments>";
const ARTIFACT_EXTS = "mp4|webm|mov|mkv|m4v|png|jpe?g|gif|webp|svg|bmp|csv|tsv|md|markdown|txt|json|ya?ml|pdf|zip|tar|gz|xlsx?|docx?|pptx?|log|wav|mp3|m4a|html?|css|jsx?|tsx?|py|rs|sh|toml|ini|xml";
const PATH_RE = new RegExp(`(?:(?:~|\\.{1,2})?\\/)?(?:[\\w.@%+-]+\\/)*[\\w.@%+-]+\\.(?:${ARTIFACT_EXTS})`, "gi");
const URL_RE = /https?:\/\/[^\s<>"'`)\]]+/gi;

/** Human-readable byte size for attachment/card footers. */
export function formatBytes(size: number): string {
  const n = Math.max(0, Number(size) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** The backend process cwd is used when the composer cwd is root/unset. */
function baseCwd(cwd = ""): string {
  const clean = String(cwd || "").trim();
  return clean && clean !== "/" ? clean : "";
}

/** Open an external URL or local file URL through the Tauri opener. */
function openExternal(url: string): void {
  if (!url) return;
  if ("__TAURI_INTERNALS__" in window) {
    void openUrl(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

/** Open a cited local file in its default app, falling back to its raw URL. */
function openFile(absolutePath: string, rawPath: string, cwd = ""): void {
  if (!absolutePath && !rawPath) return;
  if ("__TAURI_INTERNALS__" in window) {
    void openPath(absolutePath || rawPath).catch(() => openExternal(fileRawUrl(rawPath || absolutePath, baseCwd(cwd))));
    return;
  }
  openExternal(fileRawUrl(rawPath || absolutePath, baseCwd(cwd)));
}

/** Drop cached metadata/previews so edited files refresh in every card. */
export function invalidateFileMeta(): void {
  META_CACHE.clear();
  META_VERSION[1]((v) => v + 1);
}

/** Cached metadata loader shared across cards/history renders. */
async function cachedMeta(path: string, cwd: string): Promise<FileMeta | null> {
  const key = `${cwd}::${path}`;
  const hit = META_CACHE.get(key);
  if (hit && Date.now() - hit.at < META_TTL_MS) return hit.meta;
  const meta = await fetchFileMeta(path, cwd);
  META_CACHE.set(key, { meta, at: Date.now() });
  return meta;
}

/** Strip the trailing Sources section from an agent reply for display. */
export function visibleReplyText(text: string): string {
  const raw = String(text || "");
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const heading = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?Sources:?(?:\*\*|__)?\s*$/i;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!heading.test(lines[i] ?? "")) continue;
    return lines.slice(0, i).join("\n").replace(/\s+$/, "");
  }
  return raw;
}

/** Extract artifact paths and cited URLs from one agent reply. */
export function extractCitations(text: string): { paths: string[]; links: { url: string; title?: string }[] } {
  const raw = String(text || "");
  const titles = new Map<string, string>();
  const mdLink = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = mdLink.exec(raw)) !== null) {
    titles.set(m[2] ?? "", m[1] ?? "");
  }
  const links: { url: string; title?: string }[] = [];
  const seenLinks = new Set<string>();
  URL_RE.lastIndex = 0;
  const urls = new Set<string>();
  while ((m = URL_RE.exec(raw)) !== null) {
    const url = String(m[0] || "").replace(/[.,;:!?]+$/, "");
    if (!url || seenLinks.has(url)) continue;
    seenLinks.add(url);
    urls.add(url);
    links.push({ url, title: titles.get(url) });
    if (links.length >= 20) break;
  }
  const masked = raw.replace(URL_RE, (u) => " ".repeat(u.length));
  const localLinks = masked.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, _label, target) => ` ${target} `);
  const paths: string[] = [];
  const seenPaths = new Set<string>();
  PATH_RE.lastIndex = 0;
  while ((m = PATH_RE.exec(localLinks)) !== null) {
    const token = String(m[0] || "").replace(/[.,;:!?]+$/, "");
    if (!token || seenPaths.has(token)) continue;
    if (/^https?:/i.test(token) || token.includes("://")) continue;
    seenPaths.add(token);
    paths.push(token);
    if (paths.length >= 20) break;
  }
  return { paths, links };
}

/** Build the agent-visible context block appended to a user turn. */
export function attachmentBlock(text: string, items: AttachmentRef[]): string {
  if (!items || items.length === 0) return text;
  const lines = items.map((a) => {
    if (a.kind === "url") return `url: ${a.url ?? ""}`;
    return `${a.kind}: ${a.path ?? a.name} (${a.mime || "file"}, ${formatBytes(a.size || 0)})`;
  });
  return `${text}\n\n${ATTACH_HEAD}\n${lines.join("\n")}\n${ATTACH_TAIL}\nAttached items are real files on disk; inspect or edit them in place with bash or python_exec (read_file is virtual).`;
}

/** Split a stored user turn back into clean text + attachment refs. */
export function parseAttachmentBlock(content: string): { text: string; attachments: AttachmentRef[] } {
  const raw = String(content || "");
  const start = raw.lastIndexOf(ATTACH_HEAD);
  const end = start >= 0 ? raw.indexOf(ATTACH_TAIL, start) : -1;
  if (start < 0 || end < 0) return { text: raw, attachments: [] };
  const text = raw.slice(0, start).trim();
  const block = raw.slice(start + ATTACH_HEAD.length, end).trim();
  const attachments: AttachmentRef[] = [];
  for (const line of block.split(/\r?\n/)) {
    const match = /^(image|video|audio|csv|text|file|url):\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const kind = match[1] as ArtifactKind;
    let rest = match[2] ?? "";
    if (kind === "url") {
      if (!rest) continue;
      let host = rest;
      try {
        host = new URL(rest).hostname.replace(/^www\./, "");
      } catch {
        /* keep raw URL */
      }
      attachments.push({ id: `url:${rest}`, kind: "url", name: host, url: rest });
      continue;
    }
    const paren = /^(.*)\s+\(([^()]*)\)$/.exec(rest);
    if (paren) rest = paren[1] ?? rest;
    const path = rest.trim();
    if (!path) continue;
    attachments.push({
      id: path,
      kind,
      name: path.split("/").pop() || path,
      path,
    });
  }
  return { text, attachments };
}

function IconArrow(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M5 11 11 5M6 5h5v5" />
    </svg>
  );
}

/** Small monochrome glyph for one citation pill, keyed by artifact kind. */
function CitationIcon(props: { kind: ArtifactKind }): JSX.Element {
  const common = {
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.4",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  } as const;
  if (props.kind === "image") {
    return (
      <svg {...common}>
        <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
        <circle cx="6" cy="6.5" r="1" />
        <path d="m3.5 11.5 2.8-2.6 2.2 2 1.7-1.5 2.3 2.1" />
      </svg>
    );
  }
  if (props.kind === "video") {
    return (
      <svg {...common}>
        <rect x="2.5" y="3.5" width="11" height="9" rx="1.5" />
        <path d="m6.5 6 4 2-4 2Z" />
      </svg>
    );
  }
  if (props.kind === "audio") {
    return (
      <svg {...common}>
        <path d="M4 9.5V6.5M6.5 11V5M9 12.5v-9M11.5 10V6" />
      </svg>
    );
  }
  if (props.kind === "csv") {
    return (
      <svg {...common}>
        <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
        <path d="M2.5 6.5h11M6.5 6.5V13M10 6.5V13" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M4 2.5h5l3 3V13a.5.5 0 0 1-.5.5h-7.5A.5.5 0 0 1 3.5 13V3a.5.5 0 0 1 .5-.5Z" />
      <path d="M9 2.5V5.5h3M6 8h4M6 10.5h3" />
    </svg>
  );
}

function CsvTableView(props: { preview: CsvPreview }): JSX.Element {
  return (
    <div class="artifact-csv">
      <Show when={props.preview.header.length > 0}>
        <table class="artifact-csv-table">
          <thead>
            <tr>
              <For each={props.preview.header}>{(cell) => <th>{cell}</th>}</For>
            </tr>
          </thead>
          <tbody>
            <For each={props.preview.rows}>
              {(row) => (
                <tr>
                  <For each={row}>{(cell) => <td>{cell}</td>}</For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Show>
      <Show when={props.preview.header.length === 0}>
        <p class="artifact-empty">CSV preview unavailable (file too large).</p>
      </Show>
      <p class="artifact-csv-meta">
        {props.preview.total_rows} row{props.preview.total_rows === 1 ? "" : "s"}
        {props.preview.truncated ? " · preview truncated" : ""}
        {props.preview.more_columns ? " · extra columns hidden" : ""}
      </p>
    </div>
  );
}

/** Resolve a markdown image path relative to the artifact file on disk. */
function markdownAssetUrl(src: string, artifactPath: string): string {
  const raw = String(src || "").trim();
  if (!raw) return "";
  if (/^(https?:\/\/|data:image\/|blob:)/i.test(raw)) return raw;
  if (raw.startsWith("/")) return fileRawUrl(raw);
  const slash = artifactPath.lastIndexOf("/");
  const base = slash >= 0 ? artifactPath.slice(0, slash + 1) : "";
  return fileRawUrl(`${base}${raw.replace(/^\.\//, "")}`);
}

function FileCard(props: { meta: FileMeta; cwd?: string; onEditPath?: (path: string) => void }): JSX.Element {
  const url = () => fileRawUrl(props.meta.path, baseCwd(props.cwd));
  const open = () => openFile(props.meta.path, props.meta.path, props.cwd);
  const textPreview = () => {
    const preview = props.meta.preview as TextPreview | undefined;
    return preview && typeof preview.text === "string" ? preview.text : "";
  };
  const markdownPreview = () => {
    const preview = props.meta.preview as TextPreview | undefined;
    return preview && typeof preview.text === "string" ? preview : null;
  };
  const csvPreview = () => {
    const preview = props.meta.preview as CsvPreview | undefined;
    return preview && Array.isArray(preview.header) ? preview : null;
  };
  return (
    <div class={`artifact-card is-${props.meta.artifact}`} data-kind={props.meta.artifact}>
      <Show when={props.meta.artifact === "image"}>
        <button type="button" class="artifact-media" onClick={open} title="Open image" aria-label={`Open ${props.meta.name}`}>
          <img src={url()} alt={props.meta.name} loading="lazy" />
        </button>
      </Show>
      <Show when={props.meta.artifact === "video"}>
        <video class="artifact-video" src={url()} controls preload="metadata" playsinline />
      </Show>
      <Show when={props.meta.artifact === "audio"}>
        <audio class="artifact-audio" src={url()} controls preload="metadata" />
      </Show>
      <Show when={props.meta.artifact === "csv" && csvPreview()}>
        {(preview) => <CsvTableView preview={preview()} />}
      </Show>
      <Show when={props.meta.artifact === "markdown" && markdownPreview()}>
        {(preview) => (
          <div class="artifact-markdown">
            <Markdown
              text={preview().text}
              resolveImage={(src) => markdownAssetUrl(src, props.meta.path)}
            />
            <Show when={preview().truncated}>
              <p class="artifact-empty">Preview truncated — open the file to read the rest.</p>
            </Show>
          </div>
        )}
      </Show>
      <Show when={props.meta.artifact === "text" && textPreview()}>
        <pre class="artifact-text">{textPreview()}</pre>
      </Show>
      <div class="artifact-foot">
        <span class="artifact-kind">{props.meta.artifact}</span>
        <span class="artifact-name" title={props.meta.path}>{props.meta.name}</span>
        <span class="artifact-size">{formatBytes(props.meta.size)}</span>
        <Show when={props.onEditPath}>
          <button
            type="button"
            class="artifact-edit"
            onClick={() => props.onEditPath?.(props.meta.path)}
            title="Edit with agent"
            aria-label={`Edit ${props.meta.name} with agent`}
          >
            Edit
          </button>
        </Show>
        <button type="button" class="artifact-open" onClick={open} title="Open file" aria-label={`Open ${props.meta.name}`}>
          <IconArrow />
        </button>
      </div>
    </div>
  );
}

/** Render preview cards for cited local file paths. */
export function FileCards(props: { paths: string[]; cwd?: string; onEditPath?: (path: string) => void }): JSX.Element {
  const [metas, setMetas] = createSignal<Record<string, FileMeta | null>>({});
  let timer: number | undefined;
  createEffect(() => {
    const list = props.paths;
    const cwd = baseCwd(props.cwd);
    META_VERSION[0]();
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      for (const path of list) {
        void cachedMeta(path, cwd).then((meta) => {
          setMetas((prev) => (prev[path] === meta ? prev : { ...prev, [path]: meta }));
        });
      }
    }, 140);
  });
  onCleanup(() => {
    if (timer !== undefined) window.clearTimeout(timer);
  });
  const cards = createMemo(() =>
    props.paths.flatMap((raw) => {
      const meta = metas()[raw];
      return meta ? [{ raw, meta }] : [];
    }),
  );
  return (
    <Show when={cards().length > 0}>
      <div class="artifact-grid">
        <For each={cards()}>{(item) => <FileCard meta={item.meta} cwd={props.cwd} onEditPath={props.onEditPath} />}</For>
      </div>
    </Show>
  );
}

/** Render website citation cards. */
export function LinkCards(props: { links: { url: string; title?: string }[] }): JSX.Element {
  return (
    <Show when={props.links.length > 0}>
      <div class="artifact-links">
        <For each={props.links}>
          {(link) => {
            let host = link.url;
            try {
              host = new URL(link.url).hostname.replace(/^www\./, "");
            } catch {
              /* keep raw */
            }
            return (
              <button
                type="button"
                class="artifact-link"
                title={link.url}
                onClick={() => openExternal(link.url)}
              >
                <span class="artifact-link-badge" aria-hidden="true">{host.slice(0, 1).toUpperCase()}</span>
                <span class="artifact-link-copy">
                  <span class="artifact-link-title">{link.title || host}</span>
                  <span class="artifact-link-host">{host}</span>
                </span>
                <span class="artifact-link-arrow" aria-hidden="true"><IconArrow /></span>
              </button>
            );
          }}
        </For>
      </div>
    </Show>
  );
}

type CitationItem = {
  key: string;
  label: string;
  title: string;
  kind: ArtifactKind;
  at: number;
  open: () => void;
};

type LinkCite = { url: string; title?: string };

/** Hostname without www for a link citation label. */
function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Host plus pathname shown under each link citation title. */
function linkSubtitle(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    const path = u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "");
    return `${host}${path}`;
  } catch {
    return url;
  }
}

/** Stable hue for one source host's monogram fallback. */
function hostHue(host: string): number {
  let hash = 0;
  for (let i = 0; i < host.length; i++) hash = (hash * 31 + host.charCodeAt(i)) >>> 0;
  return hash % 360;
}

/** Favicon with a colored host monogram until the image loads. */
function LinkFavicon(props: { host: string }): JSX.Element {
  const [loaded, setLoaded] = createSignal(false);
  return (
    <span
      class="link-src-fav"
      classList={{ "is-loaded": loaded() }}
      style={{ "--fav-hue": String(hostHue(props.host)) }}
      aria-hidden="true"
    >
      <Show when={!loaded()}>
        <span>{(props.host[0] || "?").toUpperCase()}</span>
      </Show>
      <img
        src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(props.host)}&sz=64`}
        alt=""
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={(event) => {
          event.currentTarget.style.display = "none";
        }}
      />
    </span>
  );
}

/** Collapsible link-sources pill with favicon stack, rows and copy reply. */
function LinkSources(props: { links: LinkCite[]; text: string }): JSX.Element {
  const [open, setOpen] = createSignal(false);
  const [showAll, setShowAll] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  let copyTimer: number | undefined;
  onCleanup(() => {
    if (copyTimer !== undefined) window.clearTimeout(copyTimer);
  });
  const hosts = createMemo(() => {
    const out: string[] = [];
    for (const link of props.links) {
      const host = linkHost(link.url);
      if (host && !out.includes(host)) out.push(host);
      if (out.length >= 4) break;
    }
    return out;
  });
  const visible = createMemo(() => (showAll() ? props.links : props.links.slice(0, 4)));
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(props.text);
      setCopied(true);
      if (copyTimer !== undefined) window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard blocked */
    }
  };
  return (
    <div class="link-sources">
      <div class="link-sources-head">
        <button
          type="button"
          class="link-sources-toggle"
          aria-expanded={open()}
          onClick={() => setOpen((v) => !v)}
        >
          <span class="link-sources-stack" aria-hidden="true">
            <For each={hosts()}>{(host) => <LinkFavicon host={host} />}</For>
          </span>
          <span class="link-sources-count">
            {props.links.length} source{props.links.length === 1 ? "" : "s"}
          </span>
          <span class="link-sources-chevron" classList={{ "is-open": open() }} aria-hidden="true">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="m4 6 4 4 4-4" />
            </svg>
          </span>
        </button>
        <button
          type="button"
          class="link-sources-copy"
          title={copied() ? "Copied" : "Copy response"}
          aria-label={copied() ? "Copied" : "Copy response"}
          onClick={() => void copy()}
        >
          <Show
            when={copied()}
            fallback={
              <svg viewBox="0 0 16 16" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" />
                <path d="M10.5 5.5V3.5a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3.5V9A1.5 1.5 0 0 0 4 10.5h1.5" />
              </svg>
            }
          >
            <svg viewBox="0 0 16 16" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m3.5 8.5 3 3 6-6.5" />
            </svg>
          </Show>
        </button>
      </div>
      <Show when={open()}>
        <div class="link-sources-panel" role="list" aria-label="Sources">
          <For each={visible()}>
            {(link) => {
              const host = linkHost(link.url);
              return (
                <button
                  type="button"
                  class="link-source-item"
                  role="listitem"
                  title={link.url}
                  onClick={() => openExternal(link.url)}
                >
                  <LinkFavicon host={host} />
                  <span class="link-source-copy">
                    <span class="link-source-title">{link.title || host}</span>
                    <span class="link-source-sub">{linkSubtitle(link.url)}</span>
                  </span>
                  <span class="link-source-open" aria-hidden="true"><IconArrow /></span>
                </button>
              );
            }}
          </For>
          <Show when={props.links.length > 4}>
            <button
              type="button"
              class="link-sources-all"
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll() ? "Show fewer sources" : `Show all ${props.links.length} sources`}
            </button>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/** Render numbered file citations plus collapsible link sources for one reply. */
export function CitationCards(props: { text: string; cwd?: string }): JSX.Element {
  const [metas, setMetas] = createSignal<Record<string, FileMeta | null>>({});
  const [expanded, setExpanded] = createSignal(false);
  let timer: number | undefined;
  const cites = createMemo(() => extractCitations(props.text));
  createEffect(() => {
    const list = cites().paths;
    const cwd = baseCwd(props.cwd);
    META_VERSION[0]();
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      for (const path of list) {
        void cachedMeta(path, cwd).then((meta) => {
          setMetas((prev) => (prev[path] === meta ? prev : { ...prev, [path]: meta }));
        });
      }
    }, 140);
  });
  onCleanup(() => {
    if (timer !== undefined) window.clearTimeout(timer);
  });
  const items = createMemo<CitationItem[]>(() => {
    const rawText = props.text;
    const cwd = baseCwd(props.cwd);
    const cache = metas();
    const out: CitationItem[] = [];
    for (const path of cites().paths) {
      const meta = cache[path];
      if (!meta) continue;
      out.push({
        key: `file:${path}`,
        label: meta.name,
        title: meta.path,
        kind: meta.artifact,
        at: rawText.indexOf(path),
        open: () => openFile(meta.path, path, cwd),
      });
    }
    return out.sort((a, b) => (a.at < 0 ? Infinity : a.at) - (b.at < 0 ? Infinity : b.at));
  });
  const visible = createMemo(() => (expanded() ? items() : items().slice(0, 3)));
  const hidden = createMemo(() => Math.max(0, items().length - 3));
  return (
    <Show when={items().length > 0 || cites().links.length > 0}>
      <div class="chat-citations">
        <Show when={items().length > 0}>
          <div class="citation-pills" role="list" aria-label="Files">
            <For each={visible()}>
              {(item, index) => (
                <button
                  type="button"
                  class="cite-pill"
                  role="listitem"
                  title={item.title}
                  onClick={() => item.open()}
                >
                  <span class="cite-num">{index() + 1}</span>
                  <span class="cite-icon">
                    <CitationIcon kind={item.kind} />
                  </span>
                  <span class="cite-label">{item.label}</span>
                </button>
              )}
            </For>
            <Show when={!expanded() && hidden() > 0}>
              <button
                type="button"
                class="cite-pill cite-more"
                title={`Show ${hidden()} more source${hidden() === 1 ? "" : "s"}`}
                aria-label={`Show ${hidden()} more source${hidden() === 1 ? "" : "s"}`}
                onClick={() => setExpanded(true)}
              >
                +{hidden()}
              </button>
            </Show>
          </div>
        </Show>
        <Show when={cites().links.length > 0}>
          <LinkSources links={cites().links} text={visibleReplyText(props.text)} />
        </Show>
      </div>
    </Show>
  );
}

/** Render cards for user attachments inside the user bubble. */
export function AttachmentCards(props: { items: AttachmentRef[]; cwd?: string; onEditPath?: (path: string) => void }): JSX.Element {
  const paths = createMemo(() => props.items.filter((a) => !!a.path).map((a) => a.path!));
  const links = createMemo(() =>
    props.items.filter((a) => a.kind === "url" && !!a.url).map((a) => ({ url: a.url!, title: a.name })),
  );
  return (
    <Show when={props.items.length > 0}>
      <div class="chat-citations">
        <Show when={paths().length > 0}>
          <FileCards paths={paths()} cwd={props.cwd} onEditPath={props.onEditPath} />
        </Show>
        <Show when={links().length > 0}>
          <LinkCards links={links()} />
        </Show>
      </div>
    </Show>
  );
}
