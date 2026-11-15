import { useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { api, type BackendLogEntry } from "@/lib/api";
import { Button, Section } from "@/components/ui";

export default function BackendLogs() {
  const [entries, setEntries] = useState<BackendLogEntry[]>([]);
  const [level, setLevel] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setBusy(true);
      try {
        const result = await api.backendLogs({ level, q: query, limit: 500 });
        if (!cancelled) {
          setEntries(result.entries);
          setWarning(result.persistenceError ?? "");
          setError("");
        }
      } catch (err) {
        if (!cancelled)
          setError(
            err instanceof Error ? err.message : "Chargement impossible",
          );
      } finally {
        if (!cancelled) setBusy(false);
      }
    };
    const timeout = window.setTimeout(() => void load(), 250);
    const interval = window.setInterval(() => void load(), 15000);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      window.clearInterval(interval);
    };
  }, [level, query, refresh]);

  const download = () => {
    const url = URL.createObjectURL(
      new Blob([entries.map((entry) => JSON.stringify(entry)).join("\n")], {
        type: "application/x-ndjson",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "backend-logs.jsonl";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Section title="Journaux du backend">
      <p className="mb-3 text-sm text-muted-foreground">
        Requêtes, erreurs et détails techniques récents. Actualisation toutes
        les 15 secondes. Les journaux sont conservés sur le serveur avec
        rotation automatique.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select
          aria-label="Niveau des journaux"
          className="input-field w-auto"
          value={level}
          onChange={(event) => setLevel(event.target.value)}
        >
          <option value="">Tous les niveaux</option>
          <option value="error">Erreurs</option>
          <option value="warn">Avertissements</option>
          <option value="info">Informations</option>
        </select>
        <input
          aria-label="Rechercher dans les journaux"
          className="input-field min-w-48 flex-1"
          placeholder="Message ou référence de requête…"
          value={query}
          maxLength={200}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button
          icon={<RefreshCw />}
          disabled={busy}
          onClick={() => setRefresh((value) => value + 1)}
        >
          Actualiser
        </Button>
        <Button
          icon={<Download />}
          disabled={!entries.length || Boolean(error)}
          onClick={download}
        >
          Télécharger
        </Button>
      </div>
      {error && (
        <p role="alert" className="mb-3 text-danger">
          {error}
        </p>
      )}
      {warning && (
        <p role="alert" className="mb-3 text-warning">
          {warning}
        </p>
      )}
      <p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
        {busy ? "Chargement…" : `${entries.length} entrées récentes`}
      </p>
      <div
        className="max-h-[65vh] overflow-auto rounded border border-border"
        aria-label="Journaux du backend"
      >
        {entries.map((entry, index) => (
          <div
            key={`${entry.timestamp}:${index}`}
            className="border-b border-border p-3 last:border-b-0"
          >
            <div className="flex flex-wrap gap-2 text-sm">
              <time dateTime={entry.timestamp}>
                {new Date(entry.timestamp).toLocaleString("fr-BE")}
              </time>
              <span
                className={
                  entry.level === "error"
                    ? "text-danger"
                    : entry.level === "warn"
                      ? "text-warning"
                      : "text-muted-foreground"
                }
              >
                {entry.level}
              </span>
              {entry.requestId && (
                <code className="break-all text-muted-foreground">
                  {entry.requestId}
                </code>
              )}
            </div>
            <pre className="mt-1 whitespace-pre-wrap break-words text-sm">
              {entry.message}
            </pre>
          </div>
        ))}
        {!busy && !error && entries.length === 0 && (
          <p className="p-3 text-muted-foreground">
            Aucune entrée correspondante.
          </p>
        )}
      </div>
    </Section>
  );
}
