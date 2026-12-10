"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Download } from "lucide-react";
import { exportRows, type ExportColumn } from "@/lib/export";
import type { ItrExportRow } from "@/lib/queries/tax-itr";
import { useRouter } from "next/navigation";
import { packetWorksheets, type CaPacketModel } from "@/lib/analytics/ca-packet";
import type { ItrPrefill } from "@/lib/analytics/itr-prefill";

/**
 * ITR CSV/XLSX export that fetches its rows on click instead of shipping one
 * row per closed trade in the RSC payload on every render (~4.8 MB at 25k
 * trades, paid even by visitors who never export). Same columns, same values,
 * same order (closed trades then exited IPOs) as the old inline `itrRows` —
 * /api/tax-itr builds them from the identical shared base the page renders
 * from (lib/queries/tax-itr.ts). Pattern copied from the /cash ledger export.
 */

/**
 * What the CA packet panel says when generation throws (CC-F2). After the
 * server answered ok the packet IS recorded, so the words say exactly that.
 */
export function caPacketFailureMessage(recorded: boolean): string {
  return recorded
    ? "The packet was generated and recorded, but the file could not be written — generate again."
    : "The packet could not be generated — the journal did not answer. Try again.";
}

const COLS: ExportColumn<ItrExportRow>[] = [
  { key: "scrip", label: "Scrip" }, { key: "acquired", label: "Date of acquisition" },
  { key: "sold", label: "Date of sale" }, { key: "cost", label: "Cost of acquisition" },
  { key: "consideration", label: "Sale consideration" }, { key: "netGain", label: "Net gain (post-charge)" },
  { key: "term", label: "Term" }, { key: "head", label: "Head / schedule" },
  { key: "taxableGain", label: "Taxable gain (grandfathered)" },
];

export function ItrExportButtons({
  filename,
  total,
  person,
  note,
}: {
  filename: string;
  total: number;
  /** v4.5.0 wave TP — the tax person key the page is showing. The export is
   *  built over THAT person's accounts, never the selected account alone. */
  person?: string;
  /** "Tax person: <label> — accounts: A, B", written above the header row. */
  note?: string;
}) {
  const [busy, setBusy] = useState<"csv" | "xlsx" | null>(null);

  async function run(format: "csv" | "xlsx") {
    setBusy(format);
    try {
      const res = await fetch(`/api/tax-itr${person ? `?person=${encodeURIComponent(person)}` : ""}`);
      const json = await res.json().catch(() => null);
      if (!json?.ok || !Array.isArray(json.rows)) return;
      await exportRows(filename, COLS, json.rows as ItrExportRow[], format, note);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex items-center gap-1.5 print:hidden">
      <Button size="sm" variant="outline" onClick={() => run("csv")} disabled={total === 0 || busy !== null}>
        <Download className="size-3.5" /> {busy === "csv" ? "Preparing…" : "CSV"}
      </Button>
      <Button size="sm" variant="outline" onClick={() => run("xlsx")} disabled={total === 0 || busy !== null}>
        <Download className="size-3.5" /> {busy === "xlsx" ? "Preparing…" : "XLSX"}
      </Button>
    </div>
  );
}

// ── v4.9.0 W2 B-TAX (TX-13/14) — the CA packet ────────────────────────────────

/** A recorded packet as the server page hands it over: stored columns only (no model rebuilt). */
export interface CaPacketListItem {
  id: number;
  fy: string;
  generatedAt: string;
  cellsSha256: string;
}

/** One packet's "changed since", fetched on demand from GET /api/ca-packet?id=. */
interface PacketChangeView {
  changed: boolean;
  scopeChanged: boolean;
  sheetsChanged: string[];
  rowsChangedCount: number;
  /** null = itemised; otherwise why the changes are not itemised. */
  notItemisedReason: string | null;
  explainedEntries: { id: number; ts: string; summary: string | null }[];
}

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Generate (and record) the CA packet for one FY, then write it: the XLSX is
 * built cell for cell from the server's model (`packetWorksheets`), and the
 * ITR-3 prefill fragments go to a separate JSON — fragments only, never a whole
 * return. The write is a route handler + fetch + router.refresh().
 */
export function CaPacketPanel({ person, fys, packets }: { person?: string; fys: string[]; packets: CaPacketListItem[] }) {
  const router = useRouter();
  const [fy, setFy] = useState(fys[0] ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // "Changed since" is computed LAZILY, per packet, when asked (a model rebuild each).
  const [changes, setChanges] = useState<Record<number, PacketChangeView | "busy" | "error">>({});

  async function check(id: number) {
    setChanges((c) => ({ ...c, [id]: "busy" }));
    const q = new URLSearchParams({ id: String(id), ...(person ? { person } : {}) });
    try {
      const json = await (await fetch(`/api/ca-packet?${q}`)).json().catch(() => null);
      setChanges((c) => ({ ...c, [id]: json?.ok ? (json.change as PacketChangeView) : "error" }));
    } catch {
      setChanges((c) => ({ ...c, [id]: "error" }));
    }
  }

  async function generate() {
    if (!fy) return;
    setBusy(true);
    setMessage(null);
    // CC-F2 (FX-UI-a): a rejection anywhere below used to escape unhandled — the
    // packet row could be recorded on the server while no file ever arrived.
    let recorded = false;
    try {
      const res = await fetch("/api/ca-packet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ person: person ?? null, fy }),
      });
      const json = await res.json().catch(() => null);
      if (!json?.ok) {
        setMessage(json?.message ?? "The packet could not be generated.");
        return;
      }
      recorded = true;
      const model = json.model as CaPacketModel;
      const prefill = json.prefill as ItrPrefill | null;
      const sheets = packetWorksheets(
        model,
        { generatedAt: json.generatedAt ? `${json.generatedAt} UTC` : "", appVersion: json.appVersion ?? null, cellsSha256: json.cellsSha256, accountNames: json.accountNames ?? [] },
        prefill?.omitted ?? [],
      );
      const XLSX = await import("xlsx");
      const wb = XLSX.utils.book_new();
      for (const s of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s.aoa), s.name);
      XLSX.writeFile(wb, `vyuha-ca-packet-${model.fy}.xlsx`);
      if (prefill && prefill.gate.ok && prefill.fragments.length > 0) {
        download(
          `vyuha-itr3-prefill-fragments-${model.fy}.json`,
          new Blob([JSON.stringify({ assessmentYear: prefill.gate.assessmentYear, fragments: prefill.fragments, omitted: prefill.omitted }, null, 2)], { type: "application/json" }),
        );
      } else if (prefill && !prefill.gate.ok) {
        setMessage(prefill.gate.reason);
      }
      router.refresh();
    } catch {
      setMessage(caPacketFailureMessage(recorded));
      // The server may hold a new packet row even though the file failed.
      if (recorded) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 text-xs print:hidden">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">
          FY
          <select className="rounded border bg-background px-2 py-1" value={fy} onChange={(e) => setFy(e.target.value)}>
            {fys.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
        </label>
        <Button size="sm" variant="outline" onClick={generate} disabled={busy || !fy}>
          <Download className="size-3.5" /> {busy ? "Preparing…" : "Generate CA packet"}
        </Button>
      </div>
      {message && <p className="text-warning">{message}</p>}
      {packets.length > 0 && (
        <ul className="space-y-1.5">
          {packets.map((p) => {
            const c = changes[p.id];
            return (
              <li key={p.id} className="rounded border p-2">
                <span className="font-medium">FY {p.fy}</span> · generated {p.generatedAt} UTC · <span className="font-mono">{p.cellsSha256.slice(0, 12)}</span>
                {" — "}
                {c === undefined ? (
                  <Button size="sm" variant="ghost" onClick={() => check(p.id)}>Changed since?</Button>
                ) : c === "busy" ? (
                  "checking…"
                ) : c === "error" ? (
                  "could not check"
                ) : c.scopeChanged ? (
                  "scope changed (the person's accounts differ)"
                ) : c.changed ? (
                  `changed since: ${c.sheetsChanged.join(", ")} (${c.rowsChangedCount} row${c.rowsChangedCount === 1 ? "" : "s"})`
                ) : (
                  "unchanged since"
                )}
                {typeof c === "object" && c.changed && c.notItemisedReason && <p className="text-muted-foreground">{c.notItemisedReason}</p>}
                {typeof c === "object" && c.changed && !c.notItemisedReason && c.explainedEntries.length > 0 && (
                  <ul className="mt-1 list-disc pl-4 text-muted-foreground">
                    {c.explainedEntries.slice(0, 5).map((e) => (
                      <li key={e.id}>{e.ts} — {e.summary ?? "(no summary)"}</li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
