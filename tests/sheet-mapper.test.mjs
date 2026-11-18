import test from "node:test";
import assert from "node:assert/strict";
import {
  extractSpreadsheetGid,
  extractSpreadsheetId,
  filterGoogleSheetRowsByDate,
  mapGoogleSheetRows,
  parseSheetClipboard,
} from "../server/sheet-mapper.mjs";

const headers = [
  "Zaman damgası", "PERSONEL ADI", "RUHSAT SERİ NO", "PLAKA", "ŞEHİR", "TARİH", "SAAT", "İSTASYON",
  "ÇAĞRI KANALI", "ÖDEME YAPAN KİŞİ ADI", "ÖDEME YAPAN KİŞİ SOY ADI", "RANDEVUYA GİDECEK KİŞİ ADI SOY ADI",
  "TELEFON NUMARASI", "TC KİMLİK NO", "TUTAR", "MAİL ADRESİ", "SATIŞ KANALI", "MUAYENE TÜRÜ",
];

test("Google Sheets satırını seçilen fatura alanlarına dönüştürür", () => {
  const values = [headers, [
    "29.08.2026 13:45:18", "AHMET", "151205", "58ey241", "MARDİN", "27.11.2026", "15:15:00", "NUSAYBİN",
    "TAHA2", "HALİME", "KAYNAK", "MURAT KAYNAK", "5304516758", "-", "1585", "-", "TÜREV", "",
  ]];
  const [row] = mapGoogleSheetRows(values, { spreadsheetId: "sheet-1", range: "A:R" });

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
  const [row] = mapGoogleSheetRows(values);
  assert.equal(row.issueDate, "2026-08-29");
  assert.equal(row.city, "SAMSUN");
  assert.equal(row.district, "MERKEZ");
  assert.equal(row.issuer, "İKRADOR");
});

test("Google Sheets bağlantısından tablo kimliğini ayıklar", () => {
  const url = "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=24680";
  assert.equal(
    extractSpreadsheetId(url),
    "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
  );
  assert.equal(extractSpreadsheetGid(url), "24680");
});

test("Sheets'ten kopyalanan sekmeli hücreleri satırlara ayırır", () => {
  const text = `${headers.join("\t")}\n29.08.2026 13:45:18\tAHMET\t151205\t58ey241\tMARDİN\t27.11.2026\t15:15:00\tNUSAYBİN\tTAHA2\tHALİME\tKAYNAK\tMURAT KAYNAK\t5304516758\t-\t1585\t-\tTÜREV\t`;
  const values = parseSheetClipboard(text);
  const [row] = mapGoogleSheetRows(values, { sourceType: "sheet-paste", sourceKeyPrefix: "SHEET_PASTE" });

  assert.equal(values.length, 2);
  assert.equal(row.firstName, "HALİME");
  assert.equal(row.issueDate, "2026-08-29");
  assert.match(row.sourceKey, /^SHEET_PASTE:/);
});

test("tırnak içindeki satır sonlarını tek hücrede tutar", () => {
  const values = parseSheetClipboard('A\tB\n"iki\nsatır"\tdeğer');
  assert.deepEqual(values, [["A", "B"], ["iki\nsatır", "değer"]]);
});

test("yalnızca seçilen zaman damgası tarihindeki satırları bırakır", () => {
  const rows = [
    { issueDate: "2026-09-05", firstName: "BİR" },
    { issueDate: "2026-09-06", firstName: "İKİ" },
    { issueDate: "2026-09-05", firstName: "ÜÇ" },
  ];
  assert.deepEqual(filterGoogleSheetRowsByDate(rows, "2026-09-05").map((row) => row.firstName), ["BİR", "ÜÇ"]);
  assert.deepEqual(filterGoogleSheetRowsByDate(rows, ""), []);
});
