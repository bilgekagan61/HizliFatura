// Tablo verilerinin sütunlara ve fatura kayıtlarına doğru dönüştürülmesini sınar.
import test from "node:test";
import assert from "node:assert/strict";
import { applyInvoiceFields, blankClosedFields, fieldRulesOf } from "../public/js/fields.js";
import { invoiceNote } from "../public/js/invoice-details.js";
import { revalidateDrafts, setParserFirms, sheetRowToDraft } from "../public/js/parse.js";
import { buildBulkInvoiceRecord } from "../public/js/common.js";
import { toGibPortalInvoice } from "../server/gib-adapter.mjs";
import { toGibDraftPayload } from "../server/gib-portal.mjs";
import { fromDatabaseInvoice, toDatabaseInvoice } from "../server/record-map.mjs";
import {
  mapEditedSheetRows,
  mapSheetGridColumn,
  moveSheetGridColumn,
  parseSheetClipboard,
  prepareSheetGrid,
  removeSheetGridColumn,
} from "../server/sheet-mapper.mjs";

const headers = [
  "Zaman damgası", "PERSONEL ADI", "RUHSAT SERİ NO", "PLAKA", "ŞEHİR", "TARİH", "SAAT", "İSTASYON",
  "ÇAĞRI KANALI", "ÖDEME YAPAN KİŞİ ADI", "ÖDEME YAPAN KİŞİ SOY ADI", "RANDEVUYA GİDECEK KİŞİ ADI SOY ADI",
  "TELEFON NUMARASI", "TC KİMLİK NO", "TUTAR", "MAİL ADRESİ", "SATIŞ KANALI", "MUAYENE TÜRÜ",
];

test("yapıştırılan tablo satırını seçilen fatura alanlarına dönüştürür", () => {
  const values = [headers, [
    "29.08.2026 13:45:18", "AHMET", "151205", "58ey241", "MARDİN", "27.11.2026", "15:15:00", "NUSAYBİN",
    "TAHA2", "HALİME", "KAYNAK", "MURAT KAYNAK", "5304516758", "-", "1585", "-", "TÜREV", "",
  ]];
  const [row] = mapEditedSheetRows(prepareSheetGrid(values));

  assert.equal(row.issueDate, "2026-08-29");
  assert.equal(row.firstName, "HALİME");
  assert.equal(row.lastName, "KAYNAK");
  assert.equal(row.city, "MARDİN");
  assert.equal(row.district, "NUSAYBİN");
  assert.equal(row.plate, "58EY241");
  assert.equal(row.phone, "5304516758");
  assert.equal(row.taxId, "11111111111");
  assert.equal(row.taxIdConfirmed, true);
  assert.equal(row.total, 1585);
  assert.equal(row.issuer, "TÜREV");
});

test("randevu tarihi yerine zaman damgasının tarihini kullanır", () => {
  const values = [headers, [
    "29.08.2026 13:46:33", "GÜLSÜM", "226633", "58EY241", "SAMSUN", "12.12.2026", "14:30:00", "MERKEZ",
    "YENİ", "VAHAP", "ŞANAL", "VAHAP ŞANAL", "5019550724", "-", "2895", "-", "İKRADOR", "",
  ]];
  const [row] = mapEditedSheetRows(prepareSheetGrid(values));
  assert.equal(row.issueDate, "2026-08-29");
  assert.equal(row.city, "SAMSUN");
  assert.equal(row.district, "MERKEZ");
  assert.equal(row.issuer, "İKRADOR");
});

test("Sheets'ten kopyalanan sekmeli hücreleri satırlara ayırır", () => {
  const text = `${headers.join("\t")}\n29.08.2026 13:45:18\tAHMET\t151205\t58ey241\tMARDİN\t27.11.2026\t15:15:00\tNUSAYBİN\tTAHA2\tHALİME\tKAYNAK\tMURAT KAYNAK\t5304516758\t-\t1585\t-\tTÜREV\t`;
  const values = parseSheetClipboard(text);
  const [row] = mapEditedSheetRows(prepareSheetGrid(values));

  assert.equal(values.length, 2);
  assert.equal(row.firstName, "HALİME");
  assert.equal(row.issueDate, "2026-08-29");
  assert.equal(row.sourceType, "sheet-paste");
  assert.match(row.sourceKey, /^SHEET_PASTE:/);
});

test("tırnak içindeki satır sonlarını tek hücrede tutar", () => {
  const values = parseSheetClipboard('A\tB\n"iki\nsatır"\tdeğer');
  assert.deepEqual(values, [["A", "B"], ["iki\nsatır", "değer"]]);
});

test("editörde düzenlenen sütunlar kullanılır ve her satır kendi zaman damgasından tarih alır", () => {
  const grid = prepareSheetGrid([
    ["Form yanıtları"],
    ["TARİH", "Zaman damgası", "SATIŞ KANALI", "Kişi", "ÖDEME YAPAN KİŞİ SOY ADI", "TELEFON NUMARASI", "Not"],
    ["12.12.2026", "05.09.2026 12:30", "TÜREV", "Ayşe", "Test", "5301234567", "Açıklama"],
    ["14.12.2026", "2026-09-06T11:15:00", "İKRADOR", "Ali", "Test"],
  ]);
  assert.equal(grid.columns[0].field, "");
  assert.equal(grid.rows[0][6], "Açıklama");
  assert.equal(grid.firstDataRow, 3);

  mapSheetGridColumn(grid, 3, "firstName");
  assert.equal(removeSheetGridColumn(grid, 5), true);
  grid.columns.push({ label: "Ödenen", field: "" });
  const amountColumn = grid.columns.length - 1;
  mapSheetGridColumn(grid, amountColumn, "total");
  grid.rows[0][amountColumn] = "1.585,50";
  grid.rows[1][amountColumn] = "2895";
  const rows = mapEditedSheetRows(grid);
  assert.deepEqual(rows.map((row) => [row.sourceRow, row.issueDate, row.firstName, row.total, row.phone]), [
    [3, "2026-09-05", "AYŞE", 1585.5, ""],
    [4, "2026-09-06", "ALİ", 2895, ""],
  ]);
});

test("eşlenmeyen veriler kayıt oluşturmaz ve geçersiz zaman damgası satırı gösterilir", () => {
  const grid = prepareSheetGrid([
    ["Etiket", "Alıcı", "Takvim", "Ücret"],
    ["Boş kayıt notu", "", "", ""],
    ["Gerçek kayıt", "Deneme", "31.02.2026", "1585"],
  ], "first");
  mapSheetGridColumn(grid, 1, "firstName");
  mapSheetGridColumn(grid, 3, "total");
  mapSheetGridColumn(grid, 2, "timestamp");
  assert.throws(() => mapEditedSheetRows(grid), /Satır 3\./);
  grid.rows[1][2] = "28.02.2026";
  assert.deepEqual(mapEditedSheetRows(grid).map((row) => row.issueDate), ["2026-02-28"]);
  grid.columns[0].field = "timestamp";
  assert.throws(() => mapEditedSheetRows(grid), /yalnızca bir sütuna eşleyin/);
});

test("zorunlu sütun silinemez, görevi başka sütuna eşlenebilir ve hücreleriyle taşınabilir", () => {
  const grid = prepareSheetGrid([
    ["Not", "Zaman damgası", "Tutar", "Başka tarih"],
    ["Metin", "05.09.2026", "1585", "06.09.2026"],
    ["Kısa satır", "07.09.2026", "1585"],
  ]);
  assert.equal(removeSheetGridColumn(grid, 1), false);
  assert.equal(mapSheetGridColumn(grid, 1, ""), false);
  moveSheetGridColumn(grid, 1, 2);
  assert.equal(grid.columns[2].field, "timestamp");
  assert.deepEqual(grid.rows.map((row) => row[2]), ["05.09.2026", "07.09.2026"]);
  assert.deepEqual(mapEditedSheetRows(grid).map((row) => row.issueDate), ["2026-09-05", "2026-09-07"]);
  assert.equal(mapSheetGridColumn(grid, 3, "timestamp"), true);
  assert.equal(grid.columns[2].field, "");
  assert.equal(grid.columns[3].field, "timestamp");
  assert.throws(() => mapEditedSheetRows(grid), /Satır 3\./);
});

test("başlıksız 18 sütunlu Sheets verisinin eski dizilimini korur", () => {
  const [values] = parseSheetClipboard("05.09.2026\tPersonel\t123456\t34ABC123\tİstanbul\t15.10.2026\t12:00\tŞile\t-\tDeneme\tAlıcı\t-\t-\t-\t1585\t-\tTÜREV\t-");
  const [row] = mapEditedSheetRows(prepareSheetGrid([values]));
  assert.equal(row.issueDate, "2026-09-05");
  assert.equal(row.plate, "34ABC123");
  assert.equal(row.issuer, "TÜREV");
});

function bulkDrafts() {
  const firm = { key: "1", name: "Örnek Firma" };
  setParserFirms([firm]);
  const row = ["05.09.2026 12:30:00", "Örnek Ticaret", "1234567890", "1200", firm.name, "Sipariş 72"];
  const grid = prepareSheetGrid([
    ["Fatura tarihi", "Alıcı unvanı", "VKN/TCKN", "Tutar", "Kesen firma", "Fatura notu"],
    row, [...row.slice(0, -1), "Sipariş 73"], [...row], ["05.09.2026 12:31:00", ...row.slice(1)],
  ]);
  return mapEditedSheetRows(grid).map((item, i) => sheetRowToDraft(item, i + 1));
}

test("aynı tabloda yalnız birebir tekrarlanan satır mükerrer sayılır", () => {
  const drafts = bulkDrafts();
  drafts[2].issueTime = "13:00:00";
  revalidateDrafts(drafts);
  assert.deepEqual(drafts.map(d => d.duplicate), [false, false, true, false]);
  assert.ok(drafts[2].warnings.includes("Mükerrer kayıt"));
  drafts[2].serviceName = "Farklı hizmet";
  revalidateDrafts(drafts);
  assert.equal(drafts[2].duplicate, false);
  assert.ok(!drafts[2].warnings.includes("Mükerrer kayıt"));
});

test("toplu kayıt yeniden denendiğinde sıra değişse bile veritabanı istek anahtarı korunur", () => {
  const [first, second] = bulkDrafts();
  const keys = drafts => drafts.map((draft, i) => {
    const record = buildBulkInvoiceRecord({ ...draft }, [], i);
    return toDatabaseInvoice(record, draft.issuerKey).fields.istek_anahtari;
  });
  const [a, b] = keys([first, second]);
  assert.ok(a && b && a !== b);
  assert.deepEqual(keys([second, first]), [b, a]);
  assert.deepEqual(keys([second]), [b]);
});

test("farklı sektörden firma alıcısı için adres ve kişi sütunları isteğe bağlıdır", () => {
  const firm = { key: "1", name: "Örnek Firma" };
  setParserFirms([firm]);
  const grid = prepareSheetGrid([
    ["Fatura tarihi", "Alıcı unvanı", "VKN/TCKN", "Tutar", "Kesen firma", "Fatura notu"],
    ["05.09.2026", "Örnek Ticaret", "1234567890", "1200", firm.name, "Sipariş: 72\nTeslimat: Depo"],
    ["", "", "", "", "", "Bu satır yalnız not içeriyor"],
  ]);
  assert.equal(grid.columns.length, 6);
  assert.equal(removeSheetGridColumn(grid, 3), false);
  const [row, extra] = mapEditedSheetRows(grid);
  assert.equal(extra, undefined);
  const draft = sheetRowToDraft(row, 1);
  assert.equal(draft.customerType, "company");
  assert.equal(draft.title, "ÖRNEK TİCARET");
  assert.equal(draft.city, "");
  assert.equal(draft.plate, "");
  const mapped = toDatabaseInvoice(draft, firm.key);
  assert.equal(mapped.fields.fatura_notu, "Sipariş: 72\nTeslimat: Depo");
  assert.equal(toGibDraftPayload(toGibPortalInvoice(draft)).not, mapped.fields.fatura_notu);
});

test("Sheets plaka ve telefonu firma alanları kapalıyken de aynı fatura notunda saklar", () => {
  const firm = { key: '1', name: 'Örnek Firma', fields: { plaka: { shown: false }, telefon: { shown: false } } };
  setParserFirms([firm]);
  const rules = fieldRulesOf(firm);
  const grid = prepareSheetGrid([
    headers.map((name) => name === 'PLAKA' ? 'Araç Plaka No' : name),
    ['28.11.2026 13:45:18', '', '', 'Plaka: 34 abc 123', 'İstanbul', '', '', 'Şile', '', 'Deneme', 'Alıcı', '', '+90 530 123 45 67', '-', '1585', '', firm.name],
    ['28.11.2026 13:45:18', '', '', '-', 'İstanbul', '', '', 'Şile', '', 'Örnek', 'Alıcı', '', '', '-', '1585', '', firm.name],
    ['28.11.2026 13:45:18', '', '', 'B 02 ABC', 'İstanbul', '', '', 'Şile', '', 'Diğer', 'Alıcı', '', '', '-', '1585', '', firm.name],
  ]);
  const [withPlate, withoutPlate, foreignPlate] = mapEditedSheetRows(grid).map((row, index) => sheetRowToDraft(row, index + 1));
  const roundTrip = (draft) => {
    const mapped = toDatabaseInvoice(applyInvoiceFields(draft, rules), firm.key);
    return fromDatabaseInvoice({ ...mapped.fields, id: '99', kaynak: mapped.kaynak });
  };

  const saved = roundTrip(withPlate);
  assert.equal(saved.plate, '34ABC123');
  assert.equal(saved.note, 'PLAKA: 34ABC123\nTELEFON: 05301234567');
  const prepared = blankClosedFields(saved, rules);
  assert.equal(invoiceNote(prepared), saved.note);
  assert.equal(toGibDraftPayload(toGibPortalInvoice(prepared)).not, saved.note);

  const empty = roundTrip(withoutPlate);
  assert.equal(empty.status, 'Hazır');
  assert.equal(invoiceNote(empty), '');
  assert.equal(roundTrip(foreignPlate).note, 'PLAKA: B 02 ABC');
});
