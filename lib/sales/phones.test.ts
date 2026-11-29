import assert from "node:assert/strict";
import test from "node:test";
import { directLine, directLineNote, labelledHandsets, officeSwitchboards } from "./phones";

const SWITCH = "0161 496 0123";
const MOBILE = "07700 900123";
const LISTED = "07700 900999";

test("a cleared callable switchboard is the office number, not a direct line", () => {
  const contact = {
    rank: 1,
    phone: { value: SWITCH, type: "switchboard", tps_ctps_status: "clear", callable: true },
    phones: [{ value: MOBILE, kind: "mobile", tps_ctps_status: "clear", is_callable: true }],
  };
  assert.equal(directLine(contact), MOBILE);
  assert.deepEqual(officeSwitchboards({ contacts: [contact] }), [SWITCH]);
  assert.match(directLineNote({ phone: contact.phone, phone_status: "clear" }) ?? "", /office switchboard/i);
  assert.doesNotMatch(directLineNote({ phone: contact.phone, phone_status: "clear" }) ?? "", /0161|496/);
});

test("switchboard flags on type, kind, or is_switchboard are all treated as the office line", () => {
  const byKind = { phone: { value: SWITCH, kind: "company_switchboard", status: "clear", callable: true } };
  const byFlag = { phone: SWITCH, phone_status: "clear", is_switchboard: true };
  assert.equal(directLine(byKind), null);
  assert.equal(directLine(byFlag), null);
  assert.deepEqual(officeSwitchboards({ contacts: [byKind, byFlag] }), [SWITCH]);
});

test("unchecked, listed, and masked numbers are never rendered", () => {
  const contact = {
    phone: { value: SWITCH, type: "switchboard", tps_ctps_status: "not_checked", callable: false },
    phones: [
      { value: LISTED, type: "mobile", tps_ctps_status: "listed_tps", callable: false },
      { value: "07*** ***999", type: "mobile", status: "withheld" },
      { value_masked: "withheld (TPS/CTPS not_checked)", type: "switchboard" },
    ],
  };
  const lead = {
    contacts: [contact],
    company_card: {
      company_switchboard: { value_masked: "withheld (TPS/CTPS not_checked)", source_url: "https://example.com" },
      sector: "Vans",
    },
  };
  assert.equal(directLine(contact), null);
  assert.deepEqual(officeSwitchboards(lead), []);
  const note = directLineNote(contact) ?? "";
  assert.doesNotMatch(note, /0161|07700|900999|\*/);
  assert.doesNotMatch(JSON.stringify(officeSwitchboards(lead)), /withheld|0161|\*/);
});

test("a clear screen with callable false stays hidden", () => {
  const contact = { phone: { value: MOBILE, type: "mobile", tps_ctps_status: "clear", callable: false } };
  assert.equal(directLine(contact), null);
  assert.deepEqual(officeSwitchboards({ contacts: [contact] }), []);
});

test("handset labels separate callable mobiles, switchboards and withheld numbers", () => {
  const contact = {
    phones: [
      { value: MOBILE, kind: "mobile", tps_ctps_status: "clear", callable: true },
      { value: "0161 496 0999", kind: "landline", tps_ctps_status: "clear", callable: true },
      { value: SWITCH, kind: "switchboard", is_switchboard: true, tps_ctps_status: "clear", callable: true },
      { value: "07700 900777", kind: "mobile", value_withheld: true, callable: false },
    ],
  };
  const labels = labelledHandsets(contact);
  assert.deepEqual(labels, [
    { label: "Mobile", text: MOBILE },
    { label: "Office switchboard", text: SWITCH },
    { label: "Mobile", text: "Withheld" },
  ]);
  assert.doesNotMatch(JSON.stringify(labels), /900777/);
});

test("locked leads show no numbers", () => {
  const contact = { phone: { value: SWITCH, type: "switchboard", tps_ctps_status: "clear", callable: true }, locked: true };
  assert.deepEqual(officeSwitchboards({ locked: true, contacts: [contact] }), []);
  assert.equal(directLine(contact), null);
});
