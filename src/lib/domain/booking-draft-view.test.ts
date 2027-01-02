import assert from "node:assert/strict";
import { canApprove, deriveDraftState, swapCandidates } from "./booking-draft-view.ts";

const future = "2027-01-02T12:00:00Z";
const past = "2027-01-01T12:00:00Z";
const now = Date.parse("2027-01-02T00:00:00Z");

// States: a prepared draft is prepared until its expiry, then expired.
assert.equal(deriveDraftState({ status: "prepared", expires_at: future, confirmed_at: null, job_id: null }, now), "prepared");
assert.equal(deriveDraftState({ status: "prepared", expires_at: past, confirmed_at: null, job_id: null }, now), "expired");
assert.equal(deriveDraftState({ status: "prepared", expires_at: future, confirmed_at: null, job_id: null }, Date.parse(future)), "expired", "expiry instant is expired");
assert.equal(deriveDraftState({ status: "converted", expires_at: past, confirmed_at: future, job_id: "j" }, now), "converted", "converted wins over expiry");
assert.equal(deriveDraftState({ status: "cancelled", expires_at: future, confirmed_at: null, job_id: null }, now), "cancelled");

// Approve: only a prepared, confirmed draft.
assert.equal(canApprove("prepared", true), true);
assert.equal(canApprove("prepared", false), false, "unconfirmed pro blocks approve");
assert.equal(canApprove("expired", true), false);
assert.equal(canApprove("converted", true), false);
assert.equal(canApprove("cancelled", true), false);

// Swap list: no current pro, no duplicates, order kept.
const pros = [{ id: "a" }, { id: "b" }, { id: "a" }, { id: "c" }];
assert.deepEqual(swapCandidates(pros, "b"), [{ id: "a" }, { id: "c" }]);
assert.deepEqual(swapCandidates(pros, "zzz"), [{ id: "a" }, { id: "b" }, { id: "c" }]);
