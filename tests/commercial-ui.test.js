import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PLANS } from "../api/lib/plan.js";
const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
const plans = app.slice(app.indexOf("function PlansView("), app.indexOf("function ToggleRow("));
test("commercial plans keep their AI allowances and enforce the requested recording ceiling", () => {
  assert.equal(PLANS.free.maxMeetingMin, 60);
  for (const name of ["starter", "pro", "business", "enterprise"]) assert.equal(PLANS[name].maxMeetingMin, 120);
  assert.deepEqual([PLANS.free.doc, PLANS.starter.doc, PLANS.pro.doc, PLANS.business.doc], [0, 15, 40, 200]);
  assert.match(plans, /2-hour max meetings/);
});
test("self-service pricing does not promise unimplemented enterprise or compliance features", () => {
  for (const claim of ["4-hour max meetings", "HIPAA & signed DPA", "SSO/SAML + SCIM", "1-year retention", "Team dashboards & benchmarking", "Mobile & desktop apps", "Annual saves ~25%"]) assert.equal(plans.includes(claim), false, claim);
  assert.match(plans, /not included in these self-service plans/);
});
