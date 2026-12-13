import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { AppEvent } from "@packages/types";
import { fmtEur, revenueLineKindOf } from "@packages/types";
import { useReportInputs } from "@/lib/use-report-inputs";
import { DateNav, Section, Table, type TableColumn } from "@/components/ui";

type Row = { event: AppEvent; label: string; amount: number };
const thisYear = new Date().getFullYear();

export default function LocationVaisselle() {
  const [year, setYear] = useState(thisYear);
  const report = useReportInputs(year);
  const rows = useMemo<Row[]>(() => report.events
    .filter((event) => event.date.startsWith(String(year)))
    .flatMap((event) => (event.revenueLines ?? []).filter((line) => revenueLineKindOf(line) === "location_vaisselle")
      .map((line) => ({ event, label: line.label, amount: line.amount })))
    .sort((a, b) => b.event.date.localeCompare(a.event.date) || b.amount - a.amount), [report.events, year]);
  const columns: TableColumn<Row>[] = [
    { key: "date", label: "Date", render: (row) => row.event.date },
    { key: "event", label: "Événement", render: (row) => <Link className="font-medium hover:underline" to={`/events/${row.event.eventId}`}>{row.event.name}</Link> },
    { key: "label", label: "Détail", render: (row) => row.label },
    { key: "amount", label: "Montant", align: "right", trailing: true, render: (row) => fmtEur(row.amount) },
  ];
  const total = rows.reduce((sum, row) => sum + row.amount, 0);
  return <div>
    <DateNav label={String(year)} onPrev={() => setYear(year - 1)} onNext={() => setYear(year + 1)} isToday={year === thisYear} onToday={() => setYear(thisYear)} todayLabel="Cette année" />
    {report.error && <p className="my-4 text-sm text-danger">{report.error}</p>}
    {report.loading ? <p className="my-6 text-sm text-muted-foreground">Chargement…</p> : <Section title="Location vaisselle" meta={`Total signé : ${fmtEur(total)}`}>
      <Table columns={columns} rows={rows} rowKey={(row, index) => `${row.event.eventId}-${row.label}-${index}`} empty="Aucune location de vaisselle sur cette année." />
    </Section>}
  </div>;
}
