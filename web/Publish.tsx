// Publish in a widget page's full screen, like Conductor's: the person's own click makes the page public (anyone
// with the link opens it, no Dreamshift needed), every version gets its own link, and Unpublish deletes them all.
// Shown only where the server has published pages set up (server/publish.ts, scripts/server/pages.sh).
import { useEffect, useState } from "react";
import { api, type PublishedPage } from "./api.ts";
import { I } from "./icons.tsx";
import { Button, IconButton } from "./ui/parts.tsx";
import { useT } from "./i18n.ts";

/** Only a local HTML file, never a site, a directory or a widget. */
export function publishableFile(url: string): string {
  try {
    const path = new URL(url, location.href);
    if (path.origin !== location.origin) return "";
    const name = decodeURIComponent(path.pathname);
    return /^\/(local-browser|preview)\/[\w-]{16,40}\/.+\.html?$/i.test(name) && !/\.widget\.html$/i.test(name) ? path.pathname : "";
  } catch {
    return "";
  }
}

/** Publish in a widget page's full screen (`event`), or for an HTML file in the local browser (`url`). */
export function PublishButton({ taskId, title, event, url }: { taskId: string; title?: string; event?: string; url?: string }) {
  const tr = useT();
  const [available, setAvailable] = useState(false);
  const [page, setPage] = useState<PublishedPage | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => {
    let live = true;
    api.published(taskId, url).then(
      (r) => {
        if (!live || (url && !r.fileScoped)) return;
        setAvailable(r.available);
        setPage((url ? r.pages[0] : r.pages.find((p) => p.title === title && !p.versions[0]?.event.startsWith("file:"))) ?? null);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [taskId, title, url]);
  if (!available) return null;
  // A file can change after it was published: its newest state is always offered again (the server adds no version
  // when it is the same).
  const mine = event ? page?.versions.find((v) => v.event === event) : undefined;
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const publish = () =>
    run(async () => {
      const r = await api.publish(taskId, url ? { url } : { event: event ?? "" });
      setPage(r);
    });
  const unpublish = () =>
    run(async () => {
      if (page) await api.unpublish(page.key);
      setPage(null);
      setSure(false);
    });
  const copy = (url: string, what: string) => {
    void navigator.clipboard?.writeText(url).then(() => {
      setCopied(what);
      setTimeout(() => setCopied(""), 1500);
    });
  };
  return (
    <span className="wdg-pub-wrap">
      <Button size="sm" variant={page ? "outline" : "primary"} onClick={() => setOpen((o) => !o)} aria-expanded={open} tip={page ? tr("Published · anyone with the link can open it") : tr("Publish: a public link to this page")}>
        {page ? tr("Published") : tr("Publish")}
      </Button>
      {open && (
        <section className="wdg-pub" aria-label={tr("Publish")}>
          {!page ? (
            <>
              {url && <p>{tr("Only the HTML file will be shared. Separate files are excluded.")}</p>}
              <p>{tr("Publishing makes this page public. Anyone with the link can open it.")}</p>
              <Button busy={busy} size="sm" variant="primary" disabled={busy} onClick={publish}>
                {busy ? tr("Making it public…") : tr("Make public")}
              </Button>
            </>
          ) : sure ? (
            <>
              <p>{tr("Unpublish? Its link stops working and every published version is deleted.")}</p>
              <div className="wdg-pub-row">
                <Button size="sm" onClick={() => setSure(false)}>{tr("Cancel")}</Button>
                <Button busy={busy} size="sm" variant="danger" disabled={busy} onClick={unpublish}>
                  {busy ? tr("Unpublishing…") : tr("Unpublish")}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p>{tr("Public: anyone with the link can open it.")}</p>
              <div className="wdg-pub-link">
                <a href={page.url} target="_blank" rel="noreferrer">{page.url}</a>
                <IconButton size="sm" label={tr("Copy link")} onClick={() => copy(page.url, "latest")}>
                  {copied === "latest" ? <I.check /> : <I.copy />}
                </IconButton>
              </div>
              {mine ? (
                <Button size="sm" onClick={() => copy(mine.url, "version")}>
                  {copied === "version" ? tr("Copied") : tr("Copy link to version {n}", { n: mine.n })}
                </Button>
              ) : (
                <Button busy={busy} size="sm" variant="primary" disabled={busy} onClick={publish}>
                  {busy ? tr("Making it public…") : url ? tr("Publish its newest state") : tr("Make this version public")}
                </Button>
              )}
              <div className="wdg-pub-row">
                <span className="wdg-pub-n">{page.versions.length === 1 ? tr("1 version") : tr("{n} versions", { n: page.versions.length })}</span>
                <Button size="sm" variant="ghost" onClick={() => setSure(true)}>{tr("Unpublish")}</Button>
              </div>
            </>
          )}
          {error && <p className="wdg-pub-err">{error}</p>}
        </section>
      )}
    </span>
  );
}
