import test from "node:test";
import assert from "node:assert/strict";
import { upiLink, validUpiId } from "../lib/upi.ts";

test("validUpiId accepts real-looking VPAs and rejects junk", () => {
  for (const ok of ["ramesh@okaxis", "ramesh.kumar-12@ybl", "9876543210@paytm"]) assert.equal(validUpiId(ok), true, ok);
  for (const bad of ["", "ramesh", "@ybl", "ra mesh@ybl", "a@b", "x@y@z", "ramesh@123", "<script>@ybl"]) assert.equal(validUpiId(bad), false, bad);
});

test("upiLink encodes fields and rounds amount", () => {
  const l = upiLink({ upiId: "ramesh@okaxis", name: "रमेश कुमार", amount: 1800.4, note: "Order ab12" });
  assert.ok(l.startsWith("upi://pay?pa=ramesh%40okaxis&pn="));
  assert.ok(l.includes("&am=1800&cu=INR&tn=Order%20ab12"));
});
