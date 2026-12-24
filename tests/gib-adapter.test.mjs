// Fatura verilerinin Portal biçimine dönüştürülmesini ve alan kontrollerini sınar.
import test from "node:test";
import assert from "node:assert/strict";
import { applyInvoiceFields, blankClosedFields, fieldRulesOf } from "../public/js/fields.js";
import { toGibPortalInvoice, validateGibDraft } from "../server/gib-adapter.mjs";
import { toGibDraftPayload } from "../server/gib-portal.mjs";
import { fromDatabaseInvoice, toDatabaseInvoice } from "../server/record-map.mjs";

const firm = { key: "TUREV", vkn: "1234567890", taxOffice: "ÇANKAYA", address: "" };
const invoice = {
  id: "invoice-1",
  uuid: "3aa2d5e1-36cf-49fa-bc9c-a4db1d66855e",
  status: "Hazır",
  issuerKey: "TUREV",
  issuerVkn: firm.vkn,
  issuerTaxOffice: firm.taxOffice,
  issuerAddress: "",
  issueDate: "2026-08-26",
  issueTime: "14:05:07",
  invoiceType: "SATIŞ",
  customerType: "person",
  taxId: "10000000146",
  taxIdProvided: true,
  firstName: "AYŞE",
  lastName: "KAYA",
  city: "ANKARA",
  district: "ÇANKAYA",
  phone: "5551112233",
  plate: "06ABC123",
  serviceName: "DANIŞMANLIK HİZMET BEDELİ",
  quantity: 1,
  vatRate: 20,
  net: 1250,
  vat: 250,
  total: 1500,
};

test("hazır fatura GİB taslağı için doğrulanır", () => {
  assert.deepEqual(validateGibDraft(invoice, firm), []);
});

test("fatura alanları GİB Portal biçimine çevrilir", () => {
  const result = toGibPortalInvoice(invoice);
  assert.equal(result.date, "26/08/2026");
  assert.equal(result.invoiceType, "SATIS");
  assert.equal(result.taxIDOrTRID, "10000000146");
  assert.equal(result.note, "PLAKA: 06ABC123\nTELEFON: 05551112233");
  const payload = toGibDraftPayload(result);
  assert.equal(payload.not, result.note);
  assert.equal(payload.tel, "");
  assert.equal(result.items[0].name, "DANIŞMANLIK HİZMET BEDELİ");
  assert.equal(result.items[0].unitPrice, 1250);
  assert.equal(result.totalVAT, 250);
  assert.equal(result.paymentTotal, 1500);
});

test("yanlış firma hesabı engellenir", () => {
  const errors = validateGibDraft({ ...invoice, issuerKey: "IKRADOR", phone: "" }, firm);
  assert.ok(errors.includes("Faturayı kesen firma eşleşmiyor"));
});

test("plaka ve telefon olmadan GİB taslağı hazırlanabilir", () => {
  const withoutOptionalFields = { ...invoice, plate: "", phone: "" };
  assert.deepEqual(validateGibDraft(withoutOptionalFields, firm), []);

  const result = toGibPortalInvoice(withoutOptionalFields);
  assert.equal(result.note, "");
  assert.equal(result.items[0].name, "DANIŞMANLIK HİZMET BEDELİ");
});

test("şehir ve ilçe kontrolü firmanın adres kuralını izler", () => {
  const noAddress = { ...invoice, city: "", district: "", addressLine: "" };
  assert.deepEqual(validateGibDraft(noAddress, firm, fieldRulesOf(firm)), []);
  assert.equal(toGibPortalInvoice(noAddress).fullAddress, "");
  const required = fieldRulesOf({ fields: { adres: { shown: true, required: true } } });
  assert.ok(validateGibDraft(noAddress, firm, required).includes("Alıcı şehir veya ilçe bilgisi eksik"));
});

test("elle yazılan hizmet adı saklanır ve Portal'da Mal/Hizmet değerine aktarılır", () => {
  const serviceName = 'Danışmanlık ve süreç analizi';
  const rules = fieldRulesOf({ fields: { hizmet: { shown: false } } });
  const draft = applyInvoiceFields({ ...invoice, serviceName }, rules);
  const mapped = toDatabaseInvoice(draft, invoice.issuerKey);
  const prepared = blankClosedFields(fromDatabaseInvoice({ ...mapped.fields, id: invoice.id }), rules);
  assert.deepEqual(validateGibDraft(prepared, firm, rules), []);
  assert.equal(toGibDraftPayload(toGibPortalInvoice(prepared)).malHizmetTable[0].malHizmet, serviceName);
  assert.ok(validateGibDraft({ ...prepared, serviceName: '  ' }, firm, rules).includes('Mal/Hizmet açıklaması eksik'));
});

test("onaylanmış 11111111111 alıcı numarası kabul edilir", () => {
  const result = validateGibDraft({
    ...invoice,
    taxId: "11111111111",
    taxIdProvided: false,
    taxIdConfirmed: true,
  }, firm);
  assert.deepEqual(result, []);
});

test("onaysız 11111111111 alıcı numarası engellenir", () => {
  const result = validateGibDraft({
    ...invoice,
    taxId: "11111111111",
    taxIdProvided: false,
    taxIdConfirmed: false,
  }, firm);
  assert.ok(result.includes("Alıcı TC/VKN mesajda bulunamadı ve 11111111111 kullanımı onaylanmadı"));
});
