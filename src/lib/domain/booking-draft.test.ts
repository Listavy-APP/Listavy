import assert from "node:assert/strict";
import { BOOKING_WINDOWS, draftApprovalUrl, draftSummaryText, isBookingWindow, parseBookingDate } from "./booking-draft.ts";

// Dates: strict format and real calendar days only.
assert.equal(parseBookingDate("2027-03-14"), "2027-03-14");
assert.equal(parseBookingDate("2028-02-29"), "2028-02-29"); // leap day
assert.equal(parseBookingDate("2027-02-29"), null);          // not a leap year
assert.equal(parseBookingDate("2027-13-01"), null);
assert.equal(parseBookingDate("2027-3-1"), null);
assert.equal(parseBookingDate("14/03/2027"), null);
assert.equal(parseBookingDate("2027-03-14T10:00"), null);

// Windows: the three fixed-price windows only.
assert.deepEqual([...BOOKING_WINDOWS], ["morning", "afternoon", "evening"]);
assert.equal(isBookingWindow("morning"), true);
assert.equal(isBookingWindow("10:00"), false);
assert.equal(isBookingWindow(""), false);

// Approval link: our own flow, on our origin, keyed by the draft id.
assert.equal(draftApprovalUrl("abc"), "https://listavy.com/reserva/borrador/abc");

// Disclosure text: shows the snapshot, states nothing is booked or paid, and names the pro change step.
const text = draftSummaryText({
  id: "d1",
  status: "prepared",
  service_name: "Cambio de llave",
  pro_name: "Juan Pérez",
  zone: "Piantini",
  scheduled_date: "2027-03-14",
  scheduled_window: "afternoon",
  total_dop: 1500,
  confirmed: false,
});
assert.match(text, /Cambio de llave/);
assert.match(text, /Juan Pérez \(Piantini\)/);
assert.match(text, /2027-03-14, tarde/);
assert.match(text, /RD\$1,500/);
assert.match(text, /no confirmada/);
assert.match(text, /Not booked or paid yet/);
assert.match(text, /change the pro before paying/);
