// Import… on the To-dos page (advanced view, ⋯ › Import…, docs/todos.md "Import"): Linear, GitHub Issues or a CSV
// file (Jira, Asana, Trello, ClickUp, Notion …). Each brings the open issues into shared groups; run again, it adds the
// new ones and follows what was closed or moved there (server/issueimport.ts). The server picks the columns of a CSV
// file itself and shows what it found before anything is added.
import { useEffect, useMemo, useState } from "react";
import { api, type CsvPreview, type IssueImportResult } from "./api.ts";
import { I } from "./icons.tsx";
import { Button, Empty, IconButton, Segmented } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Label } from "./components/ui/label.tsx";
import { STATUS_NAMES } from "./issues.ts";
import { useT } from "./i18n.ts";
import "./css/issue-import.css";

type Source = "linear" | "github" | "csv";
type Flash = (m: string, o?: { undo?: boolean }) => void;

/** What one run did, in one line for the toast. */
export function importText(tr: ReturnType<typeof useT>, from: string, r: IssueImportResult): string {
  const into = r.groups.length ? tr(" into {groups}", { groups: r.groups.join(", ") }) : "";
  const parts = [
    r.added ? tr(r.added === 1 ? "{n} new to-do" : "{n} new to-dos", { n: r.added }) : "",
    r.updated ? tr(r.updated === 1 ? "{n} took the status from {from}" : "{n} took their status from {from}", { n: r.updated, from }) : "",
  ].filter(Boolean);
  if (!parts.length) return tr("Nothing new from {from}: everything open there is here already.", { from });
  return tr("Imported from {from}{into}: {what}.", { from, into, what: parts.join(", ") });
}

export function ImportPanel({ onClose, onDone, flash }: { onClose: () => void; onDone: () => void; flash: Flash }) {
  const tr = useT();
  const [source, setSource] = useState<Source>("linear");
  return (
    <div className="is-groups is-import" role="region" aria-label={tr("Import to-dos")}>
      <header>
        <b>{tr("Import to-dos")}</b>
        <span className="hint">{tr("The open ones come over into shared groups. Run it again any time: it adds the new ones and closes what was closed there.")}</span>
        <span className="sp" />
        <IconButton onClick={onClose} label={tr("Close")} tip={tr("Close · esc")}>
          <I.close />
        </IconButton>
      </header>
      <Segmented
        tabs
        label={tr("Import from")}
        value={source}
        onChange={setSource}
        options={[
          { value: "linear", label: "Linear" },
          { value: "github", label: "GitHub" },
          { value: "csv", label: tr("CSV file") },
        ]}
      />
      <div className="is-import-body">
        {source === "linear" && <LinearImport onDone={onDone} flash={flash} />}
        {source === "github" && <GithubImport onDone={onDone} flash={flash} />}
        {source === "csv" && <CsvImport onDone={onDone} flash={flash} />}
      </div>
    </div>
  );
}

/** A list to tick (teams, repositories) with All / None, filtered by a search once it is long. */
function Picks({ items, picked, setPicked, label, render }: { items: string[]; picked: Set<string>; setPicked: (s: Set<string>) => void; label: string; render: (id: string) => React.ReactNode }) {
  const tr = useT();
  const [q, setQ] = useState("");
  const shown = useMemo(() => (q ? items.filter((i) => i.toLowerCase().includes(q.toLowerCase())) : items), [items, q]);
  const toggle = (id: string) => {
    const n = new Set(picked);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setPicked(n);
  };
  return (
    <div className="is-import-picks" role="group" aria-label={label}>
      <div className="is-import-picks-top">
        {items.length > 8 && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Filter")} aria-label={tr("Filter {what}", { what: label })} />}
        <span className="sp" />
        <Button size="sm" variant="ghost" onClick={() => setPicked(new Set([...picked, ...shown]))}>{tr("All")}</Button>
        <Button size="sm" variant="ghost" onClick={() => setPicked(new Set([...picked].filter((p) => !shown.includes(p))))}>{tr("None")}</Button>
      </div>
      <div className="is-import-picks-list">
        {shown.map((id) => (
          <div key={id} className="is-import-pick">
            <Checkbox id={`is-pick-${id}`} checked={picked.has(id)} onCheckedChange={() => toggle(id)} />
            <Label htmlFor={`is-pick-${id}`}>{render(id)}</Label>
          </div>
        ))}
      </div>
    </div>
  );
}

function LinearImport({ onDone, flash }: { onDone: () => void; flash: Flash }) {
  const tr = useT();
  const [teams, setTeams] = useState<{ key: string; name: string }[] | null>(null);
  const [own, setOwn] = useState(true);
  const [problem, setProblem] = useState<{ text: string; needsKey: boolean } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => {
    setProblem(null);
    api.linearTeams().then(
      (r) => (setTeams(r.teams), setOwn(r.own), setPicked(new Set(r.teams.map((t) => t.key)))),
      (e: Error) => setProblem({ text: e.message, needsKey: /No Linear key/.test(e.message) }),
    );
  };
  useEffect(load, []);
  const saveKey = () => {
    if (!key.trim()) return;
    setBusy(true);
    // i18n-ignore: the key's title in the vault
    api.secretSet("LINEAR_API_KEY", key.trim(), { title: "Linear API key" }).then(
      () => (setBusy(false), setKey(""), load()),
      (e: Error) => (setBusy(false), flash(e.message)),
    );
  };
  const run = () => {
    setBusy(true);
    api.importLinear([...picked]).then(
      (r) => (setBusy(false), flash(importText(tr, "Linear", r)), onDone()),
      (e: Error) => (setBusy(false), flash(e.message)),
    );
  };
  if (problem?.needsKey)
    return (
      <div className="is-import-key">
        <p className="hint">{tr("Taskdesk reads Linear with your own API key. Make one in Linear under Settings › Account › Security & access › Personal API keys and paste it here. It goes into your Keys as LINEAR_API_KEY.")}</p>
        <div className="is-import-row">
          {/* i18n-ignore: the start of a Linear key */}
          <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveKey()} placeholder="lin_api_…" aria-label={tr("Linear API key")} autoComplete="off" />
          <Button variant="primary" busy={busy} disabled={!key.trim()} onClick={saveKey}>{tr("Save key")}</Button>
        </div>
      </div>
    );
  if (problem) return <Empty size="sm" center boxed>{problem.text}</Empty>;
  if (!teams) return <Empty size="sm" center>{tr("Asking Linear for your teams…")}</Empty>;
  if (!teams.length) return <Empty size="sm" center boxed>{tr("This Linear key sees no teams.")}</Empty>;
  const name = new Map(teams.map((t) => [t.key, t.name]));
  return (
    <>
      {!own && <p className="hint">{tr("With this server's Linear key (it reads the whole workspace). Your own key goes into your Keys as LINEAR_API_KEY.")}</p>}
      <Picks items={teams.map((t) => t.key)} picked={picked} setPicked={setPicked} label={tr("Teams")} render={(k) => <>{name.get(k)} <span className="hint">{k}</span></>} />
      <div className="is-import-go">
        <Button variant="primary" busy={busy} disabled={!picked.size} onClick={run}>
          {busy ? tr("Importing from Linear…") : tr(picked.size === 1 ? "Import from {n} team" : "Import from {n} teams", { n: picked.size })}
        </Button>
      </div>
    </>
  );
}

function GithubImport({ onDone, flash }: { onDone: () => void; flash: Flash }) {
  const tr = useT();
  const [repos, setRepos] = useState<{ name: string; private: boolean; open: number }[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.githubRepos().then(
      (r) => setRepos(r.repos),
      (e: Error) => setProblem(e.message),
    );
  }, []);
  const run = () => {
    setBusy(true);
    api.importGithub([...picked]).then(
      (r) => (setBusy(false), flash(importText(tr, "GitHub", r)), onDone()),
      (e: Error) => (setBusy(false), flash(e.message)),
    );
  };
  if (problem) return <Empty size="sm" center boxed>{problem}</Empty>;
  if (!repos) return <Empty size="sm" center>{tr("Asking GitHub for your repositories…")}</Empty>;
  if (!repos.length) return <Empty size="sm" center boxed>{tr("Your GitHub login sees no repositories with issues.")}</Empty>;
  const by = new Map(repos.map((r) => [r.name, r]));
  return (
    <>
      <p className="hint">{tr("With your own GitHub login. Each repository becomes a group; pull requests stay out.")}</p>
      <Picks
        items={repos.map((r) => r.name)}
        picked={picked}
        setPicked={setPicked}
        label={tr("Repositories")}
        render={(n) => (
          <>
            {n} {by.get(n)!.private && <span className="hint">{tr("private")}</span>}
          </>
        )}
      />
      <div className="is-import-go">
        <Button variant="primary" busy={busy} disabled={!picked.size} onClick={run}>
          {busy ? tr("Importing from GitHub…") : tr(picked.size === 1 ? "Import from {n} repository" : "Import from {n} repositories", { n: picked.size })}
        </Button>
      </div>
    </>
  );
}

/** The names of the fields the preview lists, in the order people read them. */
const FIELD_NAMES: [string, string][] = [
  ["title", "Title"],
  ["id", "Key"],
  ["status", "Status"],
  ["priority", "Priority"],
  ["assignee", "Who does it"],
  ["labels", "Labels"],
  ["due", "Due date"],
  ["group", "Group"],
  ["notes", "Notes"],
  ["completed", "Completed"],
];

function CsvImport({ onDone, flash }: { onDone: () => void; flash: Flash }) {
  const tr = useT();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) return flash(tr("The file is larger than 8 MB."));
    f.text().then((text) => {
      setFile({ name: f.name, text });
      setPreview(null);
      api.previewCsv(text, f.name).then(setPreview, (e: Error) => flash(e.message));
    });
  };
  const run = () => {
    if (!file) return;
    setBusy(true);
    api.importCsv(file.text, file.name).then(
      (r) => (setBusy(false), flash(importText(tr, file.name, r)), onDone()),
      (e: Error) => (setBusy(false), flash(e.message)),
    );
  };
  return (
    <>
      <p className="hint">{tr("An export of Jira, Asana, Trello, ClickUp, Notion, Linear or any table with a title column. Taskdesk finds the columns itself and shows them first.")}</p>
      <label className="is-import-file">
        <input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={(e) => pick(e.target.files?.[0])} />
        <I.clip />
        <span>{file ? file.name : tr("Choose a CSV file")}</span>
      </label>
      {file && !preview && <Empty size="sm" center>{tr("Reading the file…")}</Empty>}
      {preview && (
        <div className="is-import-preview">
          {preview.columns.title ? (
            <>
              <p>
                {tr("{open} open of {rows} rows, into {groups}.", { open: preview.open, rows: preview.rows, groups: preview.groups.join(", ") || "—" })}
              </p>
              <dl className="is-import-cols">
                {FIELD_NAMES.filter(([f]) => preview.columns[f]).map(([f, n]) => (
                  <div key={f}>
                    <dt>{tr(n)}</dt>
                    <dd>{preview.columns[f]}</dd>
                  </div>
                ))}
              </dl>
              {preview.sample.length > 0 && (
                <ul className="is-import-sample">
                  {preview.sample.map((s, i) => (
                    <li key={i}>
                      {s.key && <span className="hint">{s.key}</span>} {s.text} <span className="hint">· {tr(STATUS_NAMES[s.status])}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="is-import-go">
                <Button variant="primary" busy={busy} disabled={!preview.open} onClick={run}>
                  {busy ? tr("Importing…") : tr(preview.open === 1 ? "Import {n} to-do" : "Import {n} to-dos", { n: preview.open })}
                </Button>
              </div>
            </>
          ) : (
            <Empty size="sm" center boxed>{tr("No title column found: the first row needs a header like Summary, Title, Name, Task name or Card name.")}</Empty>
          )}
        </div>
      )}
    </>
  );
}
