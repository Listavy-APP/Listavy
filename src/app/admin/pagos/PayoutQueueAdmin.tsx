import { esPayouts } from "@/lib/i18n/payout-sending";
import type { AdminPayoutQueue } from "@/lib/data/payout-queue";

function who(queue: AdminPayoutQueue, id: string): string {
  return queue.proNames[id] ?? `Pro ${id.slice(0, 8)}…`;
}

function short(id: string | null): string {
  return id ? `${id.slice(0, 8)}…` : "—";
}

function dateOnly(iso: string): string {
  return new Date(iso).toLocaleDateString("es-DO", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Santo_Domingo" });
}

/** Admin view of the payout queue, batches and pulled items. The money trail is the point: nothing is hidden. */
export function PayoutQueueAdmin({ queue }: { queue: AdminPayoutQueue }) {
  return (
    <section className="stack" aria-labelledby="payout-admin-title">
      <h2 id="payout-admin-title">{esPayouts.adminTitle}</h2>

      <h3>{esPayouts.adminOpenQueue}</h3>
      {queue.openByPro.length === 0 ? <p className="muted">{esPayouts.adminNone}</p> : (
        <ul className="list">
          {queue.openByPro.map((p) => (
            <li key={p.proId} className="job-card">
              <strong>{who(queue, p.proId)}</strong>
              <div className="muted">{p.count} ítem(s) · RD${p.totalDop.toLocaleString("es-DO")}</div>
            </li>
          ))}
        </ul>
      )}

      <h3>{esPayouts.adminBatches}</h3>
      {queue.batches.length === 0 ? <p className="muted">{esPayouts.adminNone}</p> : (
        <ul className="list">
          {queue.batches.map((b) => (
            <li key={b.id} className="job-card">
              <div className="job-card-top">
                <strong>{esPayouts.adminBatchStatus[b.status] ?? b.status}</strong>
                <span className="status-pill">{dateOnly(b.createdAt)}</span>
              </div>
              <div className="muted">Lote {short(b.id)} · {who(queue, b.proId)} · RD${b.totalDop.toLocaleString("es-DO")}</div>
              {b.status === "needs_funding" ? <div className="error">{esPayouts.adminNeedsFunding}</div> : null}
              {b.failureReason ? <div className="muted">Motivo: {b.failureReason}</div> : null}
            </li>
          ))}
        </ul>
      )}

      <h3>{esPayouts.adminPulled}</h3>
      {queue.pulled.length === 0 ? <p className="muted">{esPayouts.adminNone}</p> : (
        <ul className="list">
          {queue.pulled.map((p, i) => (
            <li key={`${p.paymentId ?? "x"}-${i}`} className="job-card">
              <strong>RD${p.amountDop.toLocaleString("es-DO")}</strong>
              <div className="muted">Pago {short(p.paymentId)} · {who(queue, p.proId)} · {dateOnly(p.pulledAt)}</div>
              <div className="muted">Motivo: {p.reason ?? "—"} · Lote {short(p.batchId)}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
