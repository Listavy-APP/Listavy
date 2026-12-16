import { esPayouts } from "@/lib/i18n/payout-sending";
import type { ProPayoutView, ProBatchState } from "@/lib/data/payout-queue";

const TITLE: Record<ProBatchState, string> = {
  queued: esPayouts.queuedTitle,
  sending: esPayouts.sendingTitle,
  paid: esPayouts.paidTitle,
  problem: esPayouts.problemTitle,
};
const BODY: Record<ProBatchState, string> = {
  queued: esPayouts.queuedBody,
  sending: esPayouts.sendingBody,
  paid: esPayouts.paidBody,
  problem: esPayouts.problemBody,
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo", day: "numeric", month: "short", year: "numeric" });
}

/** Pro-facing payout status. Plain states only. Renders nothing when the pro has no queue and no batches. */
export function PayoutQueueSection({ view }: { view: ProPayoutView }) {
  if (view.queuedCount === 0 && view.batches.length === 0) return null;
  return (
    <section className="stack" aria-labelledby="payout-queue-title">
      <h2 id="payout-queue-title">{esPayouts.sectionTitle}</h2>
      {view.queuedCount > 0 ? (
        <div className="job-card">
          <div className="job-card-top">
            <strong>{TITLE.queued}</strong>
          </div>
          <p className="muted">{BODY.queued}</p>
          <div className="job-card-amount">
            {esPayouts.queuedAmount}: RD${view.queuedDop.toLocaleString("es-DO")}
          </div>
        </div>
      ) : null}
      {view.batches.length === 0 ? <p className="muted">{esPayouts.empty}</p> : (
        <ul className="list">
          {view.batches.map((b) => (
            <li key={b.id} className="job-card">
              <div className="job-card-top">
                <strong>{TITLE[b.state]}</strong>
                <span className="status-pill">{formatDate(b.createdAt)}</span>
              </div>
              <p className="muted">{BODY[b.state]}</p>
              <div className="job-card-amount">RD${b.totalDop.toLocaleString("es-DO")}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
