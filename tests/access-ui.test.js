import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
const component = (name, next) => source.slice(source.indexOf(`function ${name}(`), source.indexOf(next, source.indexOf(`function ${name}(`)));

test("settings cannot save default values when the initial server load fails", () => {
  for (const [name, next, fieldsetCount] of [["MeetingPolicyView", "/* ============================ LOGIN", 1], ["AccountSettings", "function SecHead(", 2]]) {
    const text = component(name, next);
    assert.match(text, /const \[loaded, setLoaded\] = useState\(false\)/, name);
    assert.match(text, /setLoading\(true\); setLoaded\(false\)/, name);
    assert.match(text, /if \(!r\.ok\) throw new Error[\s\S]*?setLoaded\(true\)/, name);
    assert.match(text, /const save = async[^]*?if \(!loaded \|\| saving\) return;/, name);
    assert.equal((text.match(/<fieldset disabled=\{!loaded \|\| loading \|\| saving\}/g) || []).length, fieldsetCount, name);
  }
});

test("billing and security use real API operations instead of placeholder confirmations", () => {
  const billing = component("PlanBillingView", "function PlansView(");
  assert.match(billing, /fetch\("\/api\/billing\/portal"/);
  assert.doesNotMatch(billing, /Plan cancellation requested|Visa ending|Next invoice July/);
  const settings = component("AccountSettings", "function SecHead(");
  assert.match(settings, /JSON\.stringify\(\{ all \}\)/);
  assert.match(settings, /<DangerZone email=\{user\?\.email\}/);
  assert.doesNotMatch(settings, /Account deletion requested|Session logged out|connectedAs="nicolas/);
});
