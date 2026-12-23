import { esPayouts } from "@/lib/i18n/payout-sending";
import type { AdminPayoutAttention } from "@/lib/data/payout-queue";
import { ReleasePayoutButton } from "./ReleasePayoutButton";

function dateOnly(iso: string): string {
  return new Date(iso).toLocaleDateString("es-DO", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Santo_Domingo" });
}

/** Admin attention list (policies 3 and 4). Unresolved batches get a release button; stale pending batches are for follow-up only. */
export function PayoutAttentionAdmin({ items }: { items: AdminPayoutAttention[] }) {
  return (
    <section className="stack" aria-labelledby="payout-attention-title">
      <h2 id="payout-attention-title">{esPayouts.attentionTitle}</h2>
      {items.length === 0 ? (
        <p className="muted">{esPayouts.attentionEmpty}</p>
      ) : (
        <ul className="stack">
          {items.map((it) => (
            <li key={`${it.kind}-${it.batchId}`}>
              <strong>{it.proName ?? `Pro ${it.proId.slice(0, 8)}…`}</strong>{" "}
              RD$ {it.totalDop.toLocaleString("es-DO")} · {esPayouts.adminBatchStatus[it.status] ?? it.status} ·{" "}
              {it.kind === "unresolved_problem" ? esPayouts.attentionUnresolved : esPayouts.attentionStale} ·{" "}
              {esPayouts.attentionSince} {dateOnly(it.since)}{" "}
              {it.kind === "unresolved_problem" ? <ReleasePayoutButton batchId={it.batchId} /> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
