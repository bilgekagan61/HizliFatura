import test from "node:test";
import assert from "node:assert/strict";
import { createVerifiedGibDraft, toGibDraftPayload, verifiedOfficialDocumentNumber } from "../server/gib-portal.mjs";

const details = {
  uuid: "11111111-2222-4333-8444-555555555555",
  date: "26/08/2026",
  time: "12:30:00",
  invoiceType: "SATIS",
  hangiTip: "5000/30000",
  currency: "TRY",
  taxIDOrTRID: "11111111111",
  name: "TEST",
  surname: "ALICI",
  fullAddress: "TEST ADRES",
  district: "CANKAYA",
  city: "ANKARA",
  country: "Türkiye",
  phoneNumber: "05000000000",
  note: "PLAKA: 06ABC123 | TELEFON: 05000000000",
  items: [{ name: "TEST HIZMETI", quantity: 1, unitType: "C62", unitPrice: 100, price: 100, VATRate: 20, VATAmount: 20 }],
  grandTotal: 100,
  totalVAT: 20,
  grandTotalInclVAT: 120,
  paymentTotal: 120,
};

test("yeni GİB taslağında ETTN Portal tarafından üretilir", () => {
  const payload = toGibDraftPayload(details);
  assert.equal("faturaUuid" in payload, false);
  assert.equal("ettn" in payload, false);
  assert.equal(payload.matrah, "100.00");
  assert.equal(payload.not, details.note);
  assert.equal(payload.malHizmetTable[0].kdvTutari, "20.00");
});

test("Portalın ürettiği ETTN yeni listeden doğrulanır", async () => {
  const createdRecord = {
    ettn: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    aliciVknTckn: "11111111111",
    aliciUnvanAdSoyad: "TEST ALICI",
  };
  let listCall = 0;
  const client = {
    async getAllInvoicesByDateRange() {
      listCall += 1;
      return listCall === 1 ? [] : [createdRecord];
    },
  };
  const fetchImpl = async () => new Response(JSON.stringify({ data: "Faturanız başarıyla oluşturulmuştur." }), { status: 200 });
  const result = await createVerifiedGibDraft(client, "TEST", "token", details, { fetchImpl, waitImpl: async () => {} });
  assert.equal(result.draft.uuid, createdRecord.ettn);
});

test("Portal başarı mesajı vermediğinde taslak reddedilir", async () => {
  const client = { async getAllInvoicesByDateRange() { return []; } };
  const fetchImpl = async () => new Response(JSON.stringify({ data: "ETTN geçersiz." }), { status: 200 });
  await assert.rejects(() => createVerifiedGibDraft(client, "TEST", "token", details, { fetchImpl }), /ETTN geçersiz/);
});

test("Resmi belge için Portal onayı, numara ve ETTN birlikte doğrulanır", () => {
  const invoice = { ettn: details.uuid, onayDurumu: 'Onaylandı', belgeNumarasi: 'ABC2026000000001' };
  assert.equal(verifiedOfficialDocumentNumber([invoice], invoice.ettn.toUpperCase()), invoice.belgeNumarasi);
  assert.equal(verifiedOfficialDocumentNumber([invoice], 'different-ettn'), '');
  assert.equal(verifiedOfficialDocumentNumber([{ ...invoice, onayDurumu: 'Onaylanmadı' }], invoice.ettn), '');
  assert.equal(verifiedOfficialDocumentNumber([{ ...invoice, onayDurumu: 'İptal' }], invoice.ettn), '');
  assert.equal(verifiedOfficialDocumentNumber([{ ...invoice, belgeNumarasi: 'geçici numara' }], invoice.ettn), '');
  assert.equal(verifiedOfficialDocumentNumber([{ ...invoice, belgeNumarasi: '' }], invoice.ettn), '');
});
