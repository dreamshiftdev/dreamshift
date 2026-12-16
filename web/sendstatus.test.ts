import { test } from "node:test";
import assert from "node:assert/strict";
import { failureLabel, failureText } from "./sendstatus.ts";
import { translate } from "./i18n.ts";

test("a timeout, a restored failed draft and a lost acknowledgement never claim non-delivery", () => {
  for (const failure of [{ unsure: true, error: "timeout" }, { error: "Not sure it went out (restart)" }, { network: true, message: "offline" }]) {
    assert.equal(failureLabel(failure), "Delivery unconfirmed");
    assert.match(failureText(failure), /Check the conversation/);
    assert.doesNotMatch(failureText(failure), /Not sent/);
  }
  assert.equal(translate("es", "Delivery unconfirmed"), "Entrega sin confirmar");
  assert.equal(translate("de", "Delivery unconfirmed"), "Zustellung unbestätigt");
});

test("a definite rejection retains its reason", () => {
  assert.equal(failureLabel({ error: "Rejected" }), "Not sent");
  assert.equal(failureText(new Error("Rejected")), "Not sent: Rejected");
});
