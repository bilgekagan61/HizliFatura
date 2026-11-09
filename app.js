import {
  extractSpreadsheetGid,
  extractSpreadsheetId,
  filterGoogleSheetRowsByDate,
  mapGoogleSheetRows,
  parseSheetClipboard,
} from "./sheet-mapper.mjs";

const STORAGE_KEY = "efatura-toplu-v1";
const AUTH_STORAGE_KEY = "hizlifatura-auth-preview";
const API_STATE_URL = "/api/state";

const SERVICE_NAME = "DANIŞMANLIK HİZMET BEDELİ";
const DEFAULT_TAX_ID = "11111111111";
const DEFAULT_CITY = "ANKARA";
const DEFAULT_DISTRICT = "MERKEZ";
const DEFAULT_VAT_RATE = 20;
const PARSER_VERSION = 7;
const SHEET_GRID_COLUMNS = ["timestamp", "plate", "city", "district", "firstName", "lastName", "phone", "taxId", "total", "issuer"];
const SHEET_GRID_HEADERS = [
  "Zaman damgası", "Plaka", "Şehir", "İstasyon", "Ödeme yapan kişi adı",
  "Ödeme yapan kişi soy adı", "Telefon numarası", "TC Kimlik No", "Tutar", "Satış kanalı",
];
const FULL_SHEET_HEADERS = [
  "Zaman damgası", "PERSONEL ADI", "RUHSAT SERİ NO", "PLAKA", "ŞEHİR", "TARİH", "SAAT", "İSTASYON",
  "ÇAĞRI KANALI", "ÖDEME YAPAN KİŞİ ADI", "ÖDEME YAPAN KİŞİ SOY ADI", "RANDEVUYA GİDECEK KİŞİ ADI SOY ADI",
  "TELEFON NUMARASI", "TC KİMLİK NO", "TUTAR", "MAİL ADRESİ", "SATIŞ KANALI", "MUAYENE TÜRÜ",
];

const initialState = {
  parserVersion: PARSER_VERSION,
  firms: [
    { key: "IKRADOR", name: "İKRADOR", title: "", vkn: "", taxOffice: "", address: "" },
    { key: "TUREV", name: "TÜREV", title: "", vkn: "", taxOffice: "", address: "" },
  ],
  invoices: [],
};

let state = loadState();
let parsedDrafts = [];
let activeInvoiceId = null;
let selectedInvoiceIds = new Set();
let editingInvoiceId = null;
let pendingGibInvoiceIds = [];
let gibPortalEnvironment = "TEST";
let gibTestSessionIds = new Map();
let googleSheetsConfig = { configured: false, clientId: "" };
let googleSheetsAccessToken = "";
let googleSheetsTokenExpiresAt = 0;
let sheetsImportMode = "paste";
let sheetsGridRows = [];
let authSession = null;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const el = {
  loginScreen: $("#loginScreen"),
  loginForm: $("#loginForm"),
  loginEmail: $("#loginEmail"),
  loginPassword: $("#loginPassword"),
  loginStatus: $("#loginStatus"),
  rememberLogin: $("#rememberLogin"),
  togglePasswordBtn: $("#togglePasswordBtn"),
  appShell: $("#appShell"),
  logoutBtn: $("#logoutBtn"),
  sidebarUserName: $("#sidebarUserName"),
  pageTitle: $("#pageTitle"),
  pageSubtitle: $("#pageSubtitle"),
  statusStrip: $("#statusStrip"),
  todayCount: $("#todayCount"),
  readyCount: $("#readyCount"),
  warningCount: $("#warningCount"),
  bulkDate: $("#bulkDate"),
  bulkDefaultFirm: $("#bulkDefaultFirm"),
  bulkInput: $("#bulkInput"),
  parseBulkBtn: $("#parseBulkBtn"),
  openSheetsBtn: $("#openSheetsBtn"),
  saveParsedBtn: $("#saveParsedBtn"),
  loadSampleBtn: $("#loadSampleBtn"),
  selectAllParsedBtn: $("#selectAllParsedBtn"),
  clearParsedBtn: $("#clearParsedBtn"),
  parsedTableBody: $("#parsedTableBody"),
  manualForm: $("#manualForm"),
  manualFirmSelect: $("#manualFirmSelect"),
  manualIssuerName: $("#manualIssuerName"),
  manualIssuerVkn: $("#manualIssuerVkn"),
  manualIssuerTaxOffice: $("#manualIssuerTaxOffice"),
  manualIssuerAddress: $("#manualIssuerAddress"),
  manualNet: $("#manualNet"),
  manualVat: $("#manualVat"),
  manualGross: $("#manualGross"),
  manualSubmitLabel: $("#manualSubmitLabel"),
  archiveStartDate: $("#archiveStartDate"),
  archiveEndDate: $("#archiveEndDate"),
  archiveFirmFilter: $("#archiveFirmFilter"),
  archiveSearch: $("#archiveSearch"),
  exportCsvBtn: $("#exportCsvBtn"),
  deleteSelectedBtn: $("#deleteSelectedBtn"),
  deleteSelectedLabel: $("#deleteSelectedLabel"),
  queueSelectedBtn: $("#queueSelectedBtn"),
  queueSelectedLabel: $("#queueSelectedLabel"),
  selectAllInvoices: $("#selectAllInvoices"),
  invoiceTableBody: $("#invoiceTableBody"),
  archiveSummary: $("#archiveSummary"),
  addFirmBtn: $("#addFirmBtn"),
  firmList: $("#firmList"),
  invoiceDialog: $("#invoiceDialog"),
  invoicePreview: $("#invoicePreview"),
  dialogPdfBtn: $("#dialogPdfBtn"),
  dialogCloseBtn: $("#dialogCloseBtn"),
  gibDialog: $("#gibDialog"),
  gibForm: $("#gibForm"),
  gibFirmName: $("#gibFirmName"),
  gibInvoiceCount: $("#gibInvoiceCount"),
  gibEnvironment: $("#gibEnvironment"),
  gibFormStatus: $("#gibFormStatus"),
  gibSubmitBtn: $("#gibSubmitBtn"),
  gibSubmitLabel: $("#gibSubmitLabel"),
  gibCancelBtn: $("#gibCancelBtn"),
  gibSecondaryCancelBtn: $("#gibSecondaryCancelBtn"),
  gibTestUserBtn: $("#gibTestUserBtn"),
  gibCredentialGroups: $("#gibCredentialGroups"),
  sheetsDialog: $("#sheetsDialog"),
  sheetsForm: $("#sheetsForm"),
  sheetsPasteFields: $("#sheetsPasteFields"),
  sheetsPasteGrid: $("#sheetsPasteGrid"),
  sheetsPasteGridBody: $("#sheetsPasteGridBody"),
  sheetsGridCount: $("#sheetsGridCount"),
  sheetsGridClearBtn: $("#sheetsGridClearBtn"),
  sheetsLinkFields: $("#sheetsLinkFields"),
  sheetsUrl: $("#sheetsUrl"),
  sheetsTabName: $("#sheetsTabName"),
  sheetsFilterDate: $("#sheetsFilterDate"),
  sheetsFormStatus: $("#sheetsFormStatus"),
  sheetsImportBtn: $("#sheetsImportBtn"),
  sheetsImportLabel: $("#sheetsImportLabel"),
  sheetsCloseBtn: $("#sheetsCloseBtn"),
  sheetsSecondaryCloseBtn: $("#sheetsSecondaryCloseBtn"),
  dashboardUserName: $("#dashboardUserName"),
  dashboardDateLabel: $("#dashboardDateLabel"),
  dashboardFirmName: $("#dashboardFirmName"),
  homeTodayCount: $("#homeTodayCount"),
  homeReadyCount: $("#homeReadyCount"),
  homeWarningCount: $("#homeWarningCount"),
  homeGibCount: $("#homeGibCount"),
  dashboardInvoiceBody: $("#dashboardInvoiceBody"),
  dashboardSheetsBtn: $("#dashboardSheetsBtn"),
  dashboardSheetsState: $("#dashboardSheetsState"),
  toast: $("#toast"),
};

const provinceAliases = new Map([
  ["ADANA", "ADANA"],
  ["ADIYAMAN", "ADIYAMAN"],
  ["AFYON", "AFYONKARAHİSAR"],
  ["AFYONKARAHISAR", "AFYONKARAHİSAR"],
  ["AFYONKARAHİSAR", "AFYONKARAHİSAR"],
  ["AĞRI", "AĞRI"],
  ["AGRI", "AĞRI"],
  ["AMASYA", "AMASYA"],
  ["ANKARA", "ANKARA"],
  ["ANTALYA", "ANTALYA"],
  ["ARTVİN", "ARTVİN"],
  ["ARTVIN", "ARTVİN"],
  ["AYDIN", "AYDIN"],
  ["BALIKESİR", "BALIKESİR"],
  ["BALIKESIR", "BALIKESİR"],
  ["BİLECİK", "BİLECİK"],
  ["BILECIK", "BİLECİK"],
  ["BİNGÖL", "BİNGÖL"],
  ["BINGOL", "BİNGÖL"],
  ["BİTLİS", "BİTLİS"],
  ["BITLIS", "BİTLİS"],
  ["BOLU", "BOLU"],
  ["BURDUR", "BURDUR"],
  ["BURSA", "BURSA"],
  ["ÇANAKKALE", "ÇANAKKALE"],
  ["CANAKKALE", "ÇANAKKALE"],
  ["ÇANKIRI", "ÇANKIRI"],
  ["CANKIRI", "ÇANKIRI"],
  ["ÇORUM", "ÇORUM"],
  ["CORUM", "ÇORUM"],
  ["DENİZLİ", "DENİZLİ"],
  ["DENIZLI", "DENİZLİ"],
  ["DİYARBAKIR", "DİYARBAKIR"],
  ["DIYARBAKIR", "DİYARBAKIR"],
  ["EDİRNE", "EDİRNE"],
  ["EDIRNE", "EDİRNE"],
  ["ELAZIĞ", "ELAZIĞ"],
  ["ELAZIG", "ELAZIĞ"],
  ["ERZİNCAN", "ERZİNCAN"],
  ["ERZINCAN", "ERZİNCAN"],
  ["ERZURUM", "ERZURUM"],
  ["ESKİŞEHİR", "ESKİŞEHİR"],
  ["ESKISEHIR", "ESKİŞEHİR"],
  ["GAZİANTEP", "GAZİANTEP"],
  ["GAZIANTEP", "GAZİANTEP"],
  ["GİRESUN", "GİRESUN"],
  ["GIRESUN", "GİRESUN"],
  ["GÜMÜŞHANE", "GÜMÜŞHANE"],
  ["GUMUSHANE", "GÜMÜŞHANE"],
  ["HAKKARİ", "HAKKARİ"],
  ["HAKKARI", "HAKKARİ"],
  ["HATAY", "HATAY"],
  ["ISPARTA", "ISPARTA"],
  ["MERSİN", "MERSİN"],
  ["MERSIN", "MERSİN"],
  ["İÇEL", "MERSİN"],
  ["ICEL", "MERSİN"],
  ["İSTANBUL", "İSTANBUL"],
  ["ISTANBUL", "İSTANBUL"],
  ["İST", "İSTANBUL"],
  ["IST", "İSTANBUL"],
  ["İST.", "İSTANBUL"],
  ["IST.", "İSTANBUL"],
  ["İZMİR", "İZMİR"],
  ["IZMIR", "İZMİR"],
  ["KARS", "KARS"],
  ["KASTAMONU", "KASTAMONU"],
  ["KAYSERİ", "KAYSERİ"],
  ["KAYSERI", "KAYSERİ"],
  ["KIRKLARELİ", "KIRKLARELİ"],
  ["KIRKLARELI", "KIRKLARELİ"],
  ["KIRŞEHİR", "KIRŞEHİR"],
  ["KIRSEHIR", "KIRŞEHİR"],
  ["KOCAELİ", "KOCAELİ"],
  ["KOCAELI", "KOCAELİ"],
  ["KONYA", "KONYA"],
  ["KÜTAHYA", "KÜTAHYA"],
  ["KUTAHYA", "KÜTAHYA"],
  ["MALATYA", "MALATYA"],
  ["MANİSA", "MANİSA"],
  ["MANISA", "MANİSA"],
  ["KAHRAMANMARAŞ", "KAHRAMANMARAŞ"],
  ["KAHRAMANMARAS", "KAHRAMANMARAŞ"],
  ["KAHRAMANMARAPS", "KAHRAMANMARAŞ"],
  ["MARDİN", "MARDİN"],
  ["MARDIN", "MARDİN"],
  ["MUĞLA", "MUĞLA"],
  ["MUGLA", "MUĞLA"],
  ["MUŞ", "MUŞ"],
  ["MUS", "MUŞ"],
  ["NEVŞEHİR", "NEVŞEHİR"],
  ["NEVSEHIR", "NEVŞEHİR"],
  ["NİĞDE", "NİĞDE"],
  ["NIGDE", "NİĞDE"],
  ["ORDU", "ORDU"],
  ["RİZE", "RİZE"],
  ["RIZE", "RİZE"],
  ["SAKARYA", "SAKARYA"],
  ["SAMSUN", "SAMSUN"],
  ["SİİRT", "SİİRT"],
  ["SIIRT", "SİİRT"],
  ["SİNOP", "SİNOP"],
  ["SINOP", "SİNOP"],
  ["SİVAS", "SİVAS"],
  ["SIVAS", "SİVAS"],
  ["TEKİRDAĞ", "TEKİRDAĞ"],
  ["TEKIRDAG", "TEKİRDAĞ"],
  ["TOKAT", "TOKAT"],
  ["TRABZON", "TRABZON"],
  ["TUNCELİ", "TUNCELİ"],
  ["TUNCELI", "TUNCELİ"],
  ["ŞANLIURFA", "ŞANLIURFA"],
  ["SANLIURFA", "ŞANLIURFA"],
  ["URFA", "ŞANLIURFA"],
  ["UŞAK", "UŞAK"],
  ["USAK", "UŞAK"],
  ["VAN", "VAN"],
  ["YOZGAT", "YOZGAT"],
  ["ZONGULDAK", "ZONGULDAK"],
  ["AKSARAY", "AKSARAY"],
  ["BAYBURT", "BAYBURT"],
  ["KARAMAN", "KARAMAN"],
  ["KIRIKKALE", "KIRIKKALE"],
  ["BATMAN", "BATMAN"],
  ["ŞIRNAK", "ŞIRNAK"],
  ["SIRNAK", "ŞIRNAK"],
  ["BARTIN", "BARTIN"],
  ["ARDAHAN", "ARDAHAN"],
  ["IĞDIR", "IĞDIR"],
  ["IGDIR", "IĞDIR"],
  ["YALOVA", "YALOVA"],
  ["KARABÜK", "KARABÜK"],
  ["KARABUK", "KARABÜK"],
  ["KİLİS", "KİLİS"],
  ["KILIS", "KİLİS"],
  ["OSMANİYE", "OSMANİYE"],
  ["OSMANIYE", "OSMANİYE"],
  ["DÜZCE", "DÜZCE"],
  ["DUZCE", "DÜZCE"],
]);

const districtAliases = new Map([
  ["MERKEZ", { city: "", district: "MERKEZ" }],
  ["M", { city: "", district: "MERKEZ" }],
  ["SAMANDIRA", { city: "İSTANBUL", district: "SANCAKTEPE" }],
  ["SANCAKTEPE", { city: "İSTANBUL", district: "SANCAKTEPE" }],
  ["HARACCI", { city: "İSTANBUL", district: "ARNAVUTKÖY" }],
  ["KURTKOY", { city: "İSTANBUL", district: "PENDİK" }],
  ["DUDULLU", { city: "İSTANBUL", district: "ÜMRANİYE" }],
  ["MIMARSINAN", { city: "İSTANBUL", district: "BÜYÜKÇEKMECE" }],
  ["KAVAKLI", { city: "İSTANBUL", district: "SİLİVRİ" }],
  ["ESENYURT", { city: "İSTANBUL", district: "ESENYURT" }],
  ["SILIVRI", { city: "İSTANBUL", district: "SİLİVRİ" }],
  ["TUZLA", { city: "İSTANBUL", district: "TUZLA" }],
  ["SILE", { city: "İSTANBUL", district: "ŞİLE" }],
  ["ALIAGA", { city: "İZMİR", district: "ALİAĞA" }],
  ["KESTEL", { city: "BURSA", district: "KESTEL" }],
  ["ORHANGAZI", { city: "BURSA", district: "ORHANGAZİ" }],
  ["INEGOL", { city: "BURSA", district: "İNEGÖL" }],
  ["GEMLIK", { city: "BURSA", district: "GEMLİK" }],
  ["CEHAN", { city: "ADANA", district: "CEYHAN" }],
  ["CEYHAN", { city: "ADANA", district: "CEYHAN" }],
  ["AYVALIK", { city: "BALIKESİR", district: "AYVALIK" }],
  ["MANAVGAT", { city: "ANTALYA", district: "MANAVGAT" }],
  ["ELBISTAN", { city: "KAHRAMANMARAŞ", district: "ELBİSTAN" }],
  ["SELCUKLU", { city: "KONYA", district: "SELÇUKLU" }],
  ["HADIM", { city: "KONYA", district: "HADİM" }],
  ["KARATAY", { city: "KONYA", district: "KARATAY" }],
  ["FATSA", { city: "ORDU", district: "FATSA" }],
  ["AKYURT", { city: "ANKARA", district: "AKYURT" }],
  ["GOLBASI", { city: "ANKARA", district: "GÖLBAŞI" }],
  ["BEYPAZARI", { city: "ANKARA", district: "BEYPAZARI" }],
  ["CIZRE", { city: "ŞIRNAK", district: "CİZRE" }],
  ["CORLU", { city: "TEKİRDAĞ", district: "ÇORLU" }],
  ["GOLCUK", { city: "KOCAELİ", district: "GÖLCÜK" }],
  ["GEBZE", { city: "KOCAELİ", district: "GEBZE" }],
  ["KORFEZ", { city: "KOCAELİ", district: "KÖRFEZ" }],
  ["PINARBASI", { city: "KAYSERİ", district: "PINARBAŞI" }],
  ["SILVAN", { city: "DİYARBAKIR", district: "SİLVAN" }],
  ["YESILYURT", { city: "MALATYA", district: "YEŞİLYURT" }],
  ["YUREGIR", { city: "ADANA", district: "YÜREĞİR" }],
  ["HARAMIDERE", { city: "İSTANBUL", district: "HARAMİDERE" }],
  ["ISKENDERUN", { city: "HATAY", district: "İSKENDERUN" }],
  ["ERDEMLI", { city: "MERSİN", district: "ERDEMLİ" }],
  ["BODRUM", { city: "MUĞLA", district: "BODRUM" }],
  ["BORNOVA", { city: "İZMİR", district: "BORNOVA" }],
  ["SARNIC", { city: "İZMİR", district: "SARNIÇ" }],
  ["OLTU", { city: "ERZURUM", district: "OLTU" }],
  ["IVEDIK", { city: "ANKARA", district: "İVEDİK" }],
  ["SUTCULER", { city: "ISPARTA", district: "SÜTÇÜLER" }],
  ["GEMEREK", { city: "SİVAS", district: "GEMEREK" }],
  ["ALANYA", { city: "ANTALYA", district: "ALANYA" }],
  ["NIKSAR", { city: "TOKAT", district: "NİKSAR" }],
  ["CATALCA", { city: "İSTANBUL", district: "ÇATALCA" }],
  ["GUNESLI", { city: "KAYSERİ", district: "GÜNEŞLİ" }],
  ["KARATAS", { city: "GAZİANTEP", district: "KARATAŞ" }],
]);

const knownDistricts = new Map([...districtAliases].map(([alias, details]) => [alias, details.city]));
const addressNoiseTokens = new Set(["OCAK", "SUBAT", "MART", "NISAN", "MAYIS", "HAZIRAN", "TEMMUZ", "AGUSTOS", "EYLUL", "EKIM", "KASIM", "ARALIK", "GEZICI", "YOLU", "BINEK", "IL", "ILCE"]);

const sampleInput = `155081
35DC7137
1585
M TEKRARI
Merkez 15:15
07.08.2026
5365871613
BARIŞ GÖZÜBOZ
KIRIKKALE
TC:aaaa
TÜREV

854898
34PFU317
İST. SAMANDIRA
İZZET AYAĞ(ö)
12.08.2026
14.30
5379739438
TÜREV VKN
2895
TC aaaaaaaaa

808623
35CPH719
İZMİR ALİAĞA
7 AĞUSTOS 09:45
CEMYIL YEŞİLYURT
Yeni-905548708727
İKRADOR VKN
2895 TL

16BUM951
13.08.2026
Kestel
2895
BURSA
13.07.2026
10.00
006204
5419047477
FEVZİ ÜNVER
İKRADOR
TC:24397745832
KESTEL`;

function loadState() {
  if (window.location.protocol !== "file:") return structuredClone(initialState);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(initialState);
    return normalizeState(JSON.parse(raw));
  } catch {
    return structuredClone(initialState);
  }
}

function saveState() {
  if (window.location.protocol === "file:") {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return;
  }
  void saveServerState();
}

function normalizeState(value) {
  const firms = value?.firms?.length ? value.firms : structuredClone(initialState.firms);
  return {
    parserVersion: Number(value?.parserVersion || 0),
    firms: firms.map((firm) => ({ title: "", ...firm })),
    invoices: Array.isArray(value?.invoices) ? value.invoices : [],
  };
}

async function saveServerState() {
  try {
    await fetch(API_STATE_URL, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state }),
    });
  } catch {
    // The browser copy remains available while the local service is restarting.
  }
}

async function hydrateServerState() {
  if (window.location.protocol === "file:") return;
  try {
    const response = await fetch(API_STATE_URL, { headers: { Accept: "application/json" } });
    if (!response.ok) return;
    const payload = await response.json();
    if (!payload.state) return;
    state = normalizeState(payload.state);
    const migrated = migrateSavedBulkInvoices();
    renderFirmOptions();
    updateManualIssuerFields();
    renderFirms();
    renderArchive();
    renderStats();
    if (migrated) await saveServerState();
  } catch (error) {
    console.error("Sunucu verileri yüklenemedi", error);
    toast("Kayıtlar sunucudan yüklenemedi.");
  }
}

function migrateSavedBulkInvoices() {
  if (state.parserVersion >= PARSER_VERSION) return false;
  let changed = false;

  state.invoices.forEach((invoice, index) => {
    if (!invoice.raw || invoice.status === "GİB Taslağı" || invoice.status === "GİB Test Taslağı") return;
    const lines = String(invoice.raw).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const parsed = parseRecord(lines, index + 1, invoice.issueDate, invoice.issuerKey);
    const parsedName = customerDisplayName(parsed);

    if (parsed.issuerKey && parsed.issuerKey !== invoice.issuerKey) {
      invoice.issuerKey = parsed.issuerKey;
      Object.assign(invoice, issuerDetailsFromDraft(parsed));
      changed = true;
    }
    if (parsedName && parsedName !== customerDisplayName(invoice)) {
      invoice.customerType = parsed.customerType;
      invoice.title = parsed.title;
      invoice.firstName = parsed.firstName;
      invoice.lastName = parsed.lastName;
      changed = true;
    }
    if (parsed.addressDetected && (parsed.city !== invoice.city || parsed.district !== invoice.district || invoice.addressDetected !== true)) {
      invoice.city = parsed.city;
      invoice.district = parsed.district;
      invoice.addressDetected = true;
      changed = true;
    }
    if (!invoice.plate && parsed.plate) {
      invoice.plate = parsed.plate;
      changed = true;
    }
    if (!invoice.phone && parsed.phone) {
      invoice.phone = parsed.phone;
      changed = true;
    }
    if (Number(invoice.total) >= 10_000 && parsed.total > 0 && parsed.total < 10_000) {
      invoice.total = parsed.total;
      Object.assign(invoice, calculateTotals(parsed.total, invoice.vatRate));
      changed = true;
    }
    if (invoice.taxId === DEFAULT_TAX_ID && invoice.taxIdConfirmed !== true) {
      invoice.taxIdConfirmed = true;
      changed = true;
    }
    invoice.warnings = validateDraft(invoice);
    invoice.status = invoice.warnings.length ? "Kontrol" : "Hazır";
  });

  state.parserVersion = PARSER_VERSION;
  return true;
}

async function loadGibStatus() {
  try {
    const response = await fetch("/api/gib/status", { headers: { Accept: "application/json" } });
    if (!response.ok) return;
    const status = await response.json();
    gibPortalEnvironment = status.environment || "TEST";
    el.gibEnvironment.textContent = gibPortalEnvironment;
    el.gibTestUserBtn.hidden = gibPortalEnvironment !== "TEST";
  } catch {
    gibPortalEnvironment = "TEST";
    el.gibTestUserBtn.hidden = false;
  }
}

function bindAuthEvents() {
  el.loginForm.addEventListener("submit", handlePreviewLogin);
  el.togglePasswordBtn.addEventListener("click", () => {
    const showing = el.loginPassword.type === "text";
    el.loginPassword.type = showing ? "password" : "text";
    el.togglePasswordBtn.title = showing ? "Parolayı göster" : "Parolayı gizle";
    const icon = $("i", el.togglePasswordBtn);
    icon.dataset.lucide = showing ? "eye" : "eye-off";
    if (window.lucide) lucide.createIcons();
  });
  el.logoutBtn.addEventListener("click", () => {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    sessionStorage.removeItem(AUTH_STORAGE_KEY);
    authSession = null;
    showLoginScreen();
  });
}

function initializeAuthPreview() {
  const stored = sessionStorage.getItem(AUTH_STORAGE_KEY) || localStorage.getItem(AUTH_STORAGE_KEY);
  if (!stored) {
    showLoginScreen();
    return;
  }
  try {
    authSession = JSON.parse(stored);
    showApplication();
  } catch {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    sessionStorage.removeItem(AUTH_STORAGE_KEY);
    showLoginScreen();
  }
}

function handlePreviewLogin(event) {
  event.preventDefault();
  const email = el.loginEmail.value.trim();
  const password = el.loginPassword.value;
  if (!email || password.length < 6) {
    el.loginStatus.textContent = "E-posta ve en az 6 karakterli parola girin.";
    return;
  }

  authSession = {
    email,
    name: previewUserName(email),
    role: "Yönetici",
  };
  localStorage.removeItem(AUTH_STORAGE_KEY);
  sessionStorage.removeItem(AUTH_STORAGE_KEY);
  const storage = el.rememberLogin.checked ? localStorage : sessionStorage;
  storage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authSession));
  el.loginStatus.textContent = "";
  showApplication();
  switchView("homeView");
}

function previewUserName(email) {
  const local = email.split("@")[0].replace(/[._-]+/g, " ").trim();
  if (/^bilge\b/i.test(local)) return "Bilge Kağan";
  if (/^elif\b/i.test(local)) return "Elif Kara";
  return local.split(/\s+/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ") || "Kullanıcı";
}

function showLoginScreen() {
  document.body.classList.add("auth-locked");
  el.loginScreen.classList.remove("is-hidden");
  el.appShell.classList.add("is-hidden");
  el.loginPassword.type = "password";
  setTimeout(() => el.loginEmail.focus(), 0);
}

function showApplication() {
  document.body.classList.remove("auth-locked");
  el.loginScreen.classList.add("is-hidden");
  el.appShell.classList.remove("is-hidden");
  const name = authSession?.name || "Bilge Kağan";
  el.sidebarUserName.textContent = name;
  el.dashboardUserName.textContent = name.split(" ")[0];
  renderDashboard();
  if (window.lucide) lucide.createIcons();
}

function init() {
  const today = localDateValue();
  el.bulkDate.value = today;
  el.archiveStartDate.value = today;
  el.archiveEndDate.value = today;
  el.manualForm.issueDate.value = today;
  el.manualForm.issueTime.value = currentTime();

  bindAuthEvents();
  bindEvents();
  renderFirmOptions();
  updateManualIssuerFields();
  renderFirms();
  renderArchive();
  renderStats();
  renderDashboard();
  renderParsedTable();
  updateManualTotals();

  if (window.lucide) lucide.createIcons();
  initializeAuthPreview();
  void hydrateServerState();
  void loadGibStatus();
  void loadGoogleSheetsConfig();
}

function bindEvents() {
  $$(".nav-item").forEach((button) => {
    button.addEventListener("click", () => switchView(button.dataset.view));
  });

  $$('[data-go-view]').forEach((button) => {
    button.addEventListener("click", () => switchView(button.dataset.goView));
  });

  el.dashboardSheetsBtn.addEventListener("click", () => {
    switchView("bulkView");
    openSheetsDialog();
  });

  el.parseBulkBtn.addEventListener("click", () => {
    parsedDrafts = parseBulkText(el.bulkInput.value, el.bulkDate.value, el.bulkDefaultFirm.value);
    renderParsedTable();
    el.saveParsedBtn.disabled = parsedDrafts.length === 0;
    toast(`${parsedDrafts.length} kayıt çözümlendi.`);
  });

  el.openSheetsBtn.addEventListener("click", openSheetsDialog);
  el.sheetsForm.addEventListener("submit", importGoogleSheet);
  el.sheetsPasteGrid.addEventListener("paste", handleSheetsGridPaste);
  el.sheetsPasteGridBody.addEventListener("input", handleSheetsGridEdit);
  el.sheetsGridClearBtn.addEventListener("click", clearSheetsGrid);
  $$("[data-sheets-mode]").forEach((button) => {
    button.addEventListener("click", () => setSheetsImportMode(button.dataset.sheetsMode));
  });
  [el.sheetsCloseBtn, el.sheetsSecondaryCloseBtn].forEach((button) => {
    button.addEventListener("click", () => el.sheetsDialog.close());
  });

  el.saveParsedBtn.addEventListener("click", saveSelectedDrafts);
  el.loadSampleBtn.addEventListener("click", () => {
    el.bulkInput.value = sampleInput;
    toast("Örnek kayıtlar yüklendi.");
  });
  el.selectAllParsedBtn.addEventListener("click", () => {
    parsedDrafts = parsedDrafts.map((draft) => ({ ...draft, selected: true }));
    renderParsedTable();
  });
  el.clearParsedBtn.addEventListener("click", () => {
    parsedDrafts = [];
    renderParsedTable();
    el.saveParsedBtn.disabled = true;
  });

  el.parsedTableBody.addEventListener("input", handleParsedEdit);
  el.parsedTableBody.addEventListener("change", handleParsedCheck);
  el.parsedTableBody.addEventListener("focusout", () => renderParsedTable());

  el.manualFirmSelect.addEventListener("change", updateManualIssuerFields);
  [el.manualIssuerName, el.manualIssuerVkn, el.manualIssuerTaxOffice, el.manualIssuerAddress].forEach((node) => {
    node.addEventListener("input", syncManualIssuerFirm);
  });
  el.manualForm.addEventListener("input", updateManualTotals);
  el.manualForm.addEventListener("submit", saveManualInvoice);

  $$(".segmented [data-customer-type]").forEach((button) => {
    button.addEventListener("click", () => setManualCustomerType(button.dataset.customerType));
  });

  [el.archiveStartDate, el.archiveEndDate, el.archiveFirmFilter, el.archiveSearch].forEach((node) => {
    node.addEventListener("input", renderArchive);
    node.addEventListener("change", renderArchive);
  });
  el.exportCsvBtn.addEventListener("click", exportArchiveCsv);
  el.deleteSelectedBtn.addEventListener("click", deleteSelectedInvoices);
  el.queueSelectedBtn.addEventListener("click", () => openGibDialog([...selectedInvoiceIds]));
  el.selectAllInvoices.addEventListener("change", handleSelectAllInvoices);

  el.addFirmBtn.addEventListener("click", addFirm);
  el.firmList.addEventListener("input", handleFirmEdit);
  el.firmList.addEventListener("click", handleFirmDelete);

  el.invoiceTableBody.addEventListener("click", handleInvoiceAction);
  el.invoiceTableBody.addEventListener("change", handleInvoiceSelection);
  el.dialogCloseBtn.addEventListener("click", () => el.invoiceDialog.close());
  el.dialogPdfBtn.addEventListener("click", () => {
    const invoice = state.invoices.find((item) => item.id === activeInvoiceId);
    if (invoice) downloadInvoicePdf(invoice);
  });
  el.gibForm.addEventListener("submit", submitGibDrafts);
  el.gibTestUserBtn.addEventListener("click", loadGibTestUser);
  [el.gibCancelBtn, el.gibSecondaryCancelBtn].forEach((button) => button.addEventListener("click", closeGibDialog));
  el.gibDialog.addEventListener("close", () => {
    $$(".gib-password", el.gibCredentialGroups).forEach((input) => { input.value = ""; });
    el.gibFormStatus.textContent = "";
  });
}

function switchView(viewId) {
  $$(".view").forEach((view) => view.classList.toggle("active-view", view.id === viewId));
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === viewId));
  el.statusStrip.classList.toggle("is-hidden", viewId === "homeView");

  const titles = {
    homeView: ["Ana Sayfa", "Fatura operasyonunun güncel durumu."],
    bulkView: ["Toplu Kesim", "Ham kayıtlar faturaya dönüştürülür."],
    manualView: ["Manuel Fatura", "Portal alanlarıyla bire bir kayıt oluşturulur."],
    archiveView: ["Faturalar", "Kayıtları inceleyin ve kendi firma hesaplarında GİB Portal taslağı oluşturun."],
    firmsView: ["Şirketler", "Fatura kesen kendi şirketleriniz yönetilir."],
  };
  [el.pageTitle.textContent, el.pageSubtitle.textContent] = titles[viewId] || titles.homeView;
  if (viewId === "homeView") renderDashboard();
  if (viewId === "archiveView") renderArchive();
}

function renderFirmOptions() {
  const bulkValue = el.bulkDefaultFirm.value;
  const manualValue = el.manualFirmSelect.value;
  const archiveValue = el.archiveFirmFilter.value;
  const options = state.firms
    .map((firm) => `<option value="${escapeHtml(firm.key)}">${escapeHtml(firm.name)}</option>`)
    .join("");
  el.bulkDefaultFirm.innerHTML = `<option value="">Otomatik</option>${options}`;
  el.manualFirmSelect.innerHTML = options;
  el.archiveFirmFilter.innerHTML = `<option value="">Tümü</option>${options}`;
  if (bulkValue && state.firms.some((firm) => firm.key === bulkValue)) el.bulkDefaultFirm.value = bulkValue;
  if (manualValue && state.firms.some((firm) => firm.key === manualValue)) el.manualFirmSelect.value = manualValue;
  if (archiveValue && state.firms.some((firm) => firm.key === archiveValue)) el.archiveFirmFilter.value = archiveValue;
}

function selectedManualFirm() {
  return state.firms.find((firm) => firm.key === el.manualFirmSelect.value) || state.firms[0] || {};
}

function issuerDetailsFromFirm(firm = {}) {
  return {
    issuerName: displayUpper(firm.title || firm.name),
    issuerVkn: String(firm.vkn || "").replace(/\D/g, "").slice(0, 10),
    issuerTaxOffice: displayUpper(firm.taxOffice),
    issuerAddress: displayUpper(firm.address),
  };
}

function issuerDetailsFromDraft(draft = {}) {
  const firm = state.firms.find((item) => item.key === draft.issuerKey) || {};
  const fallback = issuerDetailsFromFirm(firm);
  return {
    issuerName: displayUpper(draft.issuerName) || fallback.issuerName,
    issuerVkn: String(draft.issuerVkn || fallback.issuerVkn || "").replace(/\D/g, "").slice(0, 10),
    issuerTaxOffice: displayUpper(draft.issuerTaxOffice) || fallback.issuerTaxOffice,
    issuerAddress: displayUpper(draft.issuerAddress) || fallback.issuerAddress,
  };
}

function updateManualIssuerFields() {
  const details = issuerDetailsFromFirm(selectedManualFirm());
  el.manualIssuerName.value = details.issuerName;
  el.manualIssuerVkn.value = details.issuerVkn;
  el.manualIssuerTaxOffice.value = details.issuerTaxOffice;
  el.manualIssuerAddress.value = details.issuerAddress;
}

function setManualIssuerFields(details) {
  el.manualIssuerName.value = details.issuerName || "";
  el.manualIssuerVkn.value = details.issuerVkn || "";
  el.manualIssuerTaxOffice.value = details.issuerTaxOffice || "";
  el.manualIssuerAddress.value = details.issuerAddress || "";
}

function syncManualIssuerFirm() {
  const firm = selectedManualFirm();
  if (!firm.key) return;
  const vkn = el.manualIssuerVkn.value.replace(/\D/g, "").slice(0, 10);
  firm.title = displayUpper(el.manualIssuerName.value);
  firm.vkn = vkn;
  firm.taxOffice = displayUpper(el.manualIssuerTaxOffice.value);
  firm.address = displayUpper(el.manualIssuerAddress.value);
  el.manualIssuerVkn.value = vkn;
  saveState();
  renderFirmOptions();
  el.manualFirmSelect.value = firm.key;
  renderFirms();
}

function renderStats() {
  const today = localDateValue();
  const todayCount = state.invoices.filter((invoice) => invoice.issueDate === today).length;
  const readyCount = state.invoices.filter((invoice) => invoice.status === "Hazır").length;
  const warningCount = state.invoices.filter((invoice) => invoice.warnings?.length).length;
  el.todayCount.textContent = todayCount;
  el.readyCount.textContent = readyCount;
  el.warningCount.textContent = warningCount;
  renderDashboard();
}

function renderDashboard() {
  if (!el.dashboardInvoiceBody) return;
  const today = localDateValue();
  const invoices = Array.isArray(state.invoices) ? state.invoices : [];
  const todayCount = invoices.filter((invoice) => invoice.issueDate === today).length;
  const readyCount = invoices.filter((invoice) => invoice.status === "Hazır").length;
  const warningCount = invoices.filter((invoice) => invoice.warnings?.length || invoice.status === "Kontrol").length;
  const gibCount = invoices.filter((invoice) => String(invoice.status || "").includes("GİB")).length;

  el.homeTodayCount.textContent = todayCount;
  el.homeReadyCount.textContent = readyCount;
  el.homeWarningCount.textContent = warningCount;
  el.homeGibCount.textContent = gibCount;
  el.dashboardFirmName.textContent = state.firms[0]?.name || "Firma seçilmedi";
  el.dashboardSheetsState.textContent = googleSheetsConfig.configured ? "Bağlantı hazır" : "Kopyala/yapıştır";
  el.dashboardDateLabel.textContent = new Intl.DateTimeFormat("tr-TR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());

  const recent = [...invoices]
    .sort((a, b) => String(b.createdAt || b.issueDate || b.localNo || "").localeCompare(String(a.createdAt || a.issueDate || a.localNo || "")))
    .slice(0, 6);

  if (!recent.length) {
    el.dashboardInvoiceBody.innerHTML = `
      <tr class="dashboard-empty">
        <td colspan="5">Henüz fatura kaydı bulunmuyor.</td>
      </tr>`;
    return;
  }

  el.dashboardInvoiceBody.innerHTML = recent.map((invoice) => {
    const status = invoice.status || "Kontrol";
    const chipClass = status === "Hazır" || status.includes("Taslağı") ? "ok" : status === "Kontrol" ? "warn" : "";
    return `<tr>
      <td><strong>${escapeHtml(invoice.officialNo || invoice.localNo || "-")}</strong></td>
      <td>${escapeHtml(customerDisplayName(invoice) || "-")}</td>
      <td>${escapeHtml(firmName(invoice.issuerKey) || "-")}</td>
      <td><span class="chip ${chipClass}">${escapeHtml(status)}</span></td>
      <td class="num">${formatMoney(invoice.total || 0)} TL</td>
    </tr>`;
  }).join("");
}

function parseBulkText(raw, issueDate, defaultFirmKey) {
  const groups = splitRecords(raw);
  const drafts = groups.map((lines, index) => parseRecord(lines, index + 1, issueDate, defaultFirmKey));
  revalidateDrafts(drafts);
  return drafts;
}

async function loadGoogleSheetsConfig() {
  try {
    const response = await fetch("/api/google-sheets/config", { headers: { Accept: "application/json" } });
    if (!response.ok) return;
    googleSheetsConfig = await response.json();
  } catch {
    googleSheetsConfig = { configured: false, clientId: "" };
  } finally {
    renderDashboard();
  }
}

function openSheetsDialog() {
  setSheetsImportMode("paste");
  renderSheetsGrid();
  el.sheetsDialog.showModal();
  el.sheetsPasteGrid.focus();
}

async function importGoogleSheet(event) {
  event.preventDefault();
  if (sheetsImportMode === "paste") {
    importPastedSheetData();
    return;
  }

  const spreadsheetId = extractSpreadsheetId(el.sheetsUrl.value);
  if (!spreadsheetId) {
    el.sheetsFormStatus.textContent = "Geçerli bir Google Sheets bağlantısı girin.";
    return;
  }
  if (!googleSheetsConfig.configured || !googleSheetsConfig.clientId) {
    el.sheetsFormStatus.textContent = "Google OAuth istemci kimliği ayarlanmadan özel tablo okunamaz.";
    return;
  }

  setSheetsImportBusy(true, "Google hesabı bekleniyor...");
  try {
    const accessToken = await authorizeGoogleSheets();
    const range = await resolveGoogleSheetRange(spreadsheetId, el.sheetsUrl.value, el.sheetsTabName.value, accessToken);
    setSheetsImportBusy(true, "Satırlar okunuyor...");

    const endpoint = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;
    const response = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) {
        googleSheetsAccessToken = "";
        googleSheetsTokenExpiresAt = 0;
      }
      throw new Error(payload?.error?.message || "Google Sheets verileri alınamadı.");
    }

    const rows = mapGoogleSheetRows(payload.values, { spreadsheetId, range, defaultTaxId: DEFAULT_TAX_ID });
    completeSheetsImport(rows, "Google Sheets");
  } catch (error) {
    el.sheetsFormStatus.textContent = googleSheetsErrorMessage(error);
  } finally {
    setSheetsImportBusy(false);
  }
}

function importPastedSheetData() {
  el.sheetsFormStatus.textContent = "";
  try {
    const populatedRows = sheetsGridRows.filter(hasSheetsGridData);
    if (!populatedRows.length) throw new Error("Sheet hücrelerini tabloya yapıştırın.");
    const values = [SHEET_GRID_HEADERS, ...populatedRows.map((row) => SHEET_GRID_COLUMNS.map((field) => row[field] || ""))];
    const rows = mapGoogleSheetRows(values, {
      defaultTaxId: DEFAULT_TAX_ID,
      range: "PASTE",
      sourceType: "sheet-paste",
      sourceKeyPrefix: "SHEET_PASTE",
    });
    completeSheetsImport(rows, "Yapıştırılan veriler");
  } catch (error) {
    el.sheetsFormStatus.textContent = googleSheetsErrorMessage(error);
  }
}

function handleSheetsGridPaste(event) {
  const text = event.clipboardData?.getData("text/plain") || "";
  if (!text.trim()) return;
  event.preventDefault();
  el.sheetsFormStatus.textContent = "";
  try {
    const pastedValues = preparePastedSheetValues(parseSheetClipboard(text));
    const mappedRows = mapGoogleSheetRows(pastedValues, {
      defaultTaxId: DEFAULT_TAX_ID,
      range: "GRID",
      sourceType: "sheet-paste",
      sourceKeyPrefix: "SHEET_GRID",
    });
    sheetsGridRows = mappedRows.map(sheetMappedRowToGridRow);
    renderSheetsGrid();
    el.sheetsFormStatus.textContent = `${sheetsGridRows.length} satır hücrelere yerleştirildi.`;
  } catch (error) {
    el.sheetsFormStatus.textContent = googleSheetsErrorMessage(error);
  }
}

function preparePastedSheetValues(values) {
  if (!values.length) return values;
  const firstRow = values[0].map((cell) => normalizeText(cell));
  const hasHeaders = firstRow.includes("ZAMAN DAMGASI")
    && firstRow.some((cell) => cell === "SATIS KANALI")
    && firstRow.some((cell) => cell.includes("ODEME YAPAN KISI"));
  if (hasHeaders) return values;

  const width = Math.max(...values.map((row) => row.length));
  if (width >= FULL_SHEET_HEADERS.length) return [FULL_SHEET_HEADERS, ...values];
  if (width >= SHEET_GRID_HEADERS.length) return [SHEET_GRID_HEADERS, ...values];
  return values;
}

function sheetMappedRowToGridRow(row) {
  return {
    timestamp: row.timestamp || formatDate(row.issueDate),
    plate: row.plate || "",
    city: row.city || "",
    district: row.district || "",
    firstName: row.firstName || "",
    lastName: row.lastName || "",
    phone: row.phone || "",
    taxId: row.taxId || DEFAULT_TAX_ID,
    total: row.total || "",
    issuer: row.issuer || "",
  };
}

function renderSheetsGrid() {
  const rows = sheetsGridRows.length ? sheetsGridRows : Array.from({ length: 6 }, () => ({}));
  el.sheetsPasteGridBody.innerHTML = rows.map((row, rowIndex) => `
    <tr data-grid-row="${rowIndex}">
      <td>${rowIndex + 1}</td>
      ${SHEET_GRID_COLUMNS.map((field) => `<td contenteditable="true" data-grid-field="${field}" spellcheck="false">${escapeHtml(row[field] || "")}</td>`).join("")}
    </tr>`).join("");
  updateSheetsGridCount();
}

function handleSheetsGridEdit(event) {
  const cell = event.target.closest("[data-grid-field]");
  const row = cell?.closest("[data-grid-row]");
  if (!cell || !row) return;
  const rowIndex = Number(row.dataset.gridRow);
  while (sheetsGridRows.length <= rowIndex) sheetsGridRows.push({});
  sheetsGridRows[rowIndex][cell.dataset.gridField] = cell.textContent.replace(/\s+/g, " ").trim();
  updateSheetsGridCount();
}

function hasSheetsGridData(row) {
  return SHEET_GRID_COLUMNS.some((field) => String(row?.[field] || "").trim());
}

function updateSheetsGridCount() {
  const count = sheetsGridRows.filter(hasSheetsGridData).length;
  el.sheetsGridCount.textContent = `${count} satır`;
}

function clearSheetsGrid() {
  sheetsGridRows = [];
  renderSheetsGrid();
  el.sheetsFormStatus.textContent = "";
  el.sheetsPasteGrid.focus();
}

function completeSheetsImport(rows, sourceLabel) {
  const filterDate = el.sheetsFilterDate.value;
  if (!filterDate) throw new Error("Kesilecek kayıt tarihini seçin.");
  const selectedRows = filterGoogleSheetRowsByDate(rows, filterDate);
  if (!rows.length) throw new Error("Aktarılabilecek dolu Sheet satırı bulunamadı.");
  if (!selectedRows.length) throw new Error(`${formatDate(filterDate)} tarihli Sheet kaydı bulunamadı.`);

  parsedDrafts = selectedRows.map((row, index) => sheetRowToDraft(row, index + 1));
  revalidateDrafts(parsedDrafts);
  renderParsedTable();
  el.saveParsedBtn.disabled = parsedDrafts.length === 0;
  el.sheetsDialog.close();
  const skipped = rows.length - selectedRows.length;
  toast(skipped
    ? `${selectedRows.length} kayıt çözümlendi, diğer tarihlerdeki ${skipped} kayıt atlandı.`
    : `${selectedRows.length} ${sourceLabel} satırı çözümlendi.`);
}

async function resolveGoogleSheetRange(spreadsheetId, sheetUrl, tabName, accessToken) {
  const explicitName = String(tabName || "").trim();
  if (explicitName) return `'${explicitName.replaceAll("'", "''")}'!A:R`;

  const gid = extractSpreadsheetGid(sheetUrl);
  if (!gid) return "A:R";
  const endpoint = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title)`;
  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || "Google Sheets sayfaları alınamadı.");
  const sheet = (payload.sheets || []).find((item) => String(item?.properties?.sheetId) === gid);
  if (!sheet?.properties?.title) throw new Error("Bağlantıda seçili Google Sheets sayfası bulunamadı.");
  return `'${String(sheet.properties.title).replaceAll("'", "''")}'!A:R`;
}

function setSheetsImportMode(mode) {
  sheetsImportMode = mode === "link" ? "link" : "paste";
  $$("[data-sheets-mode]").forEach((button) => {
    button.classList.toggle("active", button.dataset.sheetsMode === sheetsImportMode);
  });
  el.sheetsPasteFields.classList.toggle("hidden", sheetsImportMode !== "paste");
  el.sheetsLinkFields.classList.toggle("hidden", sheetsImportMode !== "link");
  el.sheetsImportLabel.textContent = sheetsImportMode === "paste" ? "Verileri Çözümle" : "Google'a Bağlan ve Getir";
  el.sheetsFormStatus.textContent = sheetsImportMode === "link" && !googleSheetsConfig.configured
    ? "Google bağlantısı henüz ayarlanmadı."
    : "";
}

function sheetRowToDraft(row, rowNo) {
  const firm = state.firms.find((item) => {
    const issuer = normalizeText(row.issuer);
    return issuer === normalizeText(item.key) || issuer === normalizeText(item.name);
  });
  const totals = calculateTotals(row.total, DEFAULT_VAT_RATE);
  return {
    id: crypto.randomUUID(),
    selected: true,
    rowNo,
    raw: "",
    sourceType: row.sourceType,
    sourceKey: row.sourceKey,
    sourceRow: row.sourceRow,
    sourceReference: "",
    sourceWarnings: row.sourceWarnings || [],
    issueDate: row.issueDate,
    issueTime: currentTime(),
    invoiceType: "SATIŞ",
    issuerKey: firm?.key || "",
    customerType: "person",
    taxId: row.taxId || DEFAULT_TAX_ID,
    taxIdProvided: row.taxIdProvided,
    taxIdConfirmed: row.taxIdConfirmed,
    title: "",
    firstName: displayUpper(row.firstName),
    lastName: displayUpper(row.lastName),
    taxOffice: "",
    city: displayUpper(row.city),
    district: displayUpper(row.district),
    addressDetected: Boolean(row.city && row.district),
    serviceName: SERVICE_NAME,
    quantity: 1,
    unit: "Adet",
    total: totals.gross,
    vatRate: DEFAULT_VAT_RATE,
    net: totals.net,
    vat: totals.vat,
    plate: displayUpper(row.plate),
    phone: row.phone,
    status: "Hazır",
    warnings: [],
  };
}

async function authorizeGoogleSheets() {
  if (googleSheetsAccessToken && googleSheetsTokenExpiresAt > Date.now() + 60_000) return googleSheetsAccessToken;
  await loadGoogleIdentityServices();

  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: googleSheetsConfig.clientId,
      scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
      callback: (response) => {
        if (!response?.access_token) {
          reject(new Error(response?.error_description || "Google hesabına bağlanılamadı."));
          return;
        }
        googleSheetsAccessToken = response.access_token;
        googleSheetsTokenExpiresAt = Date.now() + (Number(response.expires_in) || 3600) * 1000;
        resolve(googleSheetsAccessToken);
      },
      error_callback: (error) => reject(new Error(error?.message || "Google giriş penceresi kapatıldı.")),
    });
    client.requestAccessToken({ prompt: "select_account" });
  });
}

function loadGoogleIdentityServices() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  const existing = document.querySelector("script[data-google-identity]");
  if (existing) {
    return new Promise((resolve, reject) => {
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", () => reject(new Error("Google bağlantı bileşeni yüklenemedi.")), { once: true });
    });
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.dataset.googleIdentity = "true";
    script.addEventListener("load", resolve, { once: true });
    script.addEventListener("error", () => reject(new Error("Google bağlantı bileşeni yüklenemedi.")), { once: true });
    document.head.append(script);
  });
}

function setSheetsImportBusy(busy, status = "") {
  el.sheetsImportBtn.disabled = busy;
  el.sheetsImportLabel.textContent = busy
    ? "Bekleyin"
    : sheetsImportMode === "paste" ? "Verileri Çözümle" : "Google'a Bağlan ve Getir";
  if (status) el.sheetsFormStatus.textContent = status;
}

function googleSheetsErrorMessage(error) {
  const message = error instanceof Error ? error.message : "Google Sheets verileri alınamadı.";
  if (/403|permission|access|forbidden|izin/i.test(message)) return "Bu Google hesabının tabloyu görüntüleme izni yok veya Sheets API etkin değil.";
  if (/404|not found|bulunamad/i.test(message)) return "Google Sheets dosyası veya yazılan sayfa adı bulunamadı.";
  return message;
}

function splitRecords(raw) {
  const separatedRaw = String(raw).replace(/^\s*(?:!+|[-=_*]{2,})\s*$/gm, "\n");
  const paragraphs = separatedRaw
    .split(/\n\s*\n/g)
    .map((block) => block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    .filter((block) => block.length);

  const sourceGroups = paragraphs.length ? paragraphs : [raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)];
  const groups = sourceGroups
    .flatMap((lines) => splitLongRecord(lines))
    .map((lines) => lines.filter((line) => !isSeparatorLine(line)));
  return mergeContinuationGroups(groups).filter(isMeaningfulRecordGroup);
}

function mergeContinuationGroups(groups) {
  let merged = groups.map((lines) => [...lines]);

  for (let index = 0; index < merged.length - 1; index += 1) {
    const current = merged[index];
    const next = merged[index + 1];
    if (!areComplementaryRecordFragments(current, next)) continue;

    merged[index] = [];
    merged[index + 1] = [...current, ...next];
  }

  merged = merged.filter((lines) => lines.length);

  for (let index = 0; index < merged.length; index += 1) {
    const lines = merged[index];
    if (!lines.length || recordCoreScore(lines) >= 2) continue;
    const previous = merged[index - 1];
    const next = merged[index + 1];

    if (previous?.length && recordCoreScore(previous) >= 2) {
      const phoneLines = !detectPhone(previous) ? lines.filter((line) => detectPhone([line])) : [];
      const plateLines = !detectPlate(previous) ? lines.filter(isPlateLine) : [];
      if (phoneLines.length || plateLines.length) merged[index - 1] = [...previous, ...phoneLines, ...plateLines];
    }
    if (next?.length && recordCoreScore(next) >= 2) {
      const plateLines = !detectPlate(next) ? lines.filter(isPlateLine) : [];
      if (plateLines.length) merged[index + 1] = [...plateLines, ...next];
    }
    merged[index] = [];
  }

  return merged.filter((lines) => lines.length);
}

function areComplementaryRecordFragments(leftLines, rightLines) {
  if (!leftLines?.length || !rightLines?.length) return false;

  const left = recordCorePresence(leftLines);
  const right = recordCorePresence(rightLines);
  const leftScore = Object.values(left).filter(Boolean).length;
  const rightScore = Object.values(right).filter(Boolean).length;
  const combinedScore = Object.keys(left).filter((key) => left[key] || right[key]).length;
  const overlap = Object.keys(left).some((key) => left[key] && right[key]);
  const leftHasAnchor = leftLines.some((line) => isReferenceLine(cleanLine(line)) || isPlateLine(cleanLine(line)));
  const rightHasAnchor = rightLines.some((line) => isReferenceLine(cleanLine(line)) || isPlateLine(cleanLine(line)));

  return leftScore > 0
    && rightScore > 0
    && leftScore < 3
    && rightScore < 3
    && combinedScore === 3
    && !overlap
    && leftHasAnchor
    && rightHasAnchor;
}

function recordCorePresence(lines) {
  const cleanedLines = lines.map(cleanLine).filter(Boolean);
  const firm = detectIssuer(cleanedLines, "");
  return {
    firm: Boolean(firm),
    total: Boolean(detectTotal(cleanedLines)),
    name: Boolean(detectName(cleanedLines, firm, "person")),
  };
}

function recordCoreScore(lines) {
  return Object.values(recordCorePresence(lines)).filter(Boolean).length;
}

function isMeaningfulRecordGroup(lines) {
  if (!lines.length) return false;
  const cleanedLines = lines.map(cleanLine).filter(Boolean);
  const hasReference = cleanedLines.some(isReferenceLine);
  const hasPlate = cleanedLines.some(isPlateLine);
  if (!hasReference && !hasPlate) return false;

  return (hasReference || hasPlate) && recordCoreScore(cleanedLines) >= 2;
}

function splitLongRecord(lines) {
  const groups = [];
  let current = [];

  for (const line of lines) {
    const currentHasPlate = current.some(isPlateLine);
    const startsWithPlate = isPlateLine(line) && (currentHasPlate || recordCoreScore(current) >= 2);
    const startsNew = (current.length >= 3 && isReferenceLine(line)) || startsWithPlate;
    if (startsNew) {
      const carriedName = startsWithPlate && currentHasPlate ? trailingNameForNextRecord(current) : "";
      groups.push(carriedName ? current.slice(0, -1) : current);
      current = carriedName ? [carriedName, line] : [line];
    } else {
      current.push(line);
    }
  }

  if (current.length) groups.push(current);
  return groups;
}

function trailingNameForNextRecord(lines) {
  if (lines.length < 2) return "";
  const lastLine = cleanLine(lines.at(-1));
  const trailingName = detectName([lastLine], null, "person");
  if (!trailingName) return "";

  const firm = detectIssuer(lines.map(cleanLine).filter(Boolean), "");
  const selectedName = detectName(lines.map(cleanLine).filter(Boolean), firm, "person");
  return selectedName && normalizeText(selectedName) !== normalizeText(trailingName) ? lines.at(-1) : "";
}

function parseRecord(lines, rowNo, issueDate, defaultFirmKey) {
  const cleanedLines = lines.map(cleanLine).filter(Boolean);
  const firm = detectIssuer(cleanedLines, defaultFirmKey);
  const sourceReference = detectReference(cleanedLines);
  const plate = detectPlate(cleanedLines);
  const phone = detectPhone(cleanedLines);
  const taxInfo = detectTaxId(cleanedLines, firm);
  const fullName = detectName(cleanedLines, firm, taxInfo.type);
  const nameParts = splitName(fullName);
  const address = detectAddress(cleanedLines);
  const total = detectTotal(cleanedLines);
  const totals = calculateTotals(total || 0, DEFAULT_VAT_RATE);
  const warnings = [];

  if (!firm) warnings.push("Firma bulunamadı");
  if (!fullName) warnings.push("Alıcı adı/unvanı bulunamadı");
  if (!total) warnings.push("Fiyat bulunamadı");
  if (!address.detected) warnings.push("Adres bulunamadı");
  if (taxInfo.raw && !taxInfo.valid) warnings.push("TC/VKN kontrol et");

  return {
    id: crypto.randomUUID(),
    selected: true,
    rowNo,
    raw: lines.join("\n"),
    sourceReference,
    issueDate,
    issueTime: currentTime(),
    invoiceType: "SATIŞ",
    issuerKey: firm?.key || defaultFirmKey || "",
    customerType: taxInfo.type,
    taxId: taxInfo.value || DEFAULT_TAX_ID,
    taxIdProvided: Boolean(taxInfo.raw),
    taxIdConfirmed: !taxInfo.raw,
    title: taxInfo.type === "company" ? fullName : "",
    firstName: taxInfo.type === "person" ? nameParts.firstName : "",
    lastName: taxInfo.type === "person" ? nameParts.lastName : "",
    taxOffice: "",
    city: address.city,
    district: address.district,
    addressDetected: address.detected,
    serviceName: SERVICE_NAME,
    quantity: 1,
    unit: "Adet",
    total,
    vatRate: DEFAULT_VAT_RATE,
    net: totals.net,
    vat: totals.vat,
    plate,
    phone,
    status: warnings.length ? "Kontrol" : "Hazır",
    warnings,
  };
}

function cleanLine(line) {
  return line
    .replace(/[*_`]+/g, "")
    .replace(/^[-=_]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isSeparatorLine(line) {
  return /^(?:!+|[-=_*]{2,})$/.test(String(line).trim());
}

function detectIssuer(lines, defaultFirmKey) {
  const haystack = normalizeText(lines.join(" "));
  const found = state.firms.find((firm) => haystack.includes(normalizeText(firm.name)) || haystack.includes(normalizeText(firm.key)));
  if (found) return found;
  return state.firms.find((firm) => firm.key === defaultFirmKey) || null;
}

function detectPlate(lines) {
  for (const line of lines) {
    const match = normalizeText(line).match(/\b(0?[1-9]|[1-7][0-9]|8[01])\s*[A-ZÇĞİÖŞÜ]{1,3}\s*\d{2,4}\b/);
    if (match) return match[0].replace(/\s+/g, "").toUpperCase();
  }
  return "";
}

function isPlateLine(line) {
  const value = normalizeText(line).replace(/^PLAKA\s*/, "").trim();
  const plate = detectPlate([value]);
  if (!plate) return false;
  const remainder = value.replace(plate, "").trim();
  return !remainder || /^\d{6}$/.test(remainder);
}

function detectReference(lines) {
  const exact = lines.find(isReferenceLine);
  if (exact) return exact.trim();
  for (const line of lines) {
    const plate = detectPlate([line]);
    if (!plate) continue;
    const remainder = normalizeText(line).replace(plate, " ");
    const match = remainder.match(/\b\d{6}\b/);
    if (match) return match[0];
  }
  return "";
}

function detectPhone(lines) {
  for (const line of lines) {
    if (line.toUpperCase().includes("TC")) continue;
    const matches = String(line).match(/(?:\+?90[\s().-]*)?0?5(?:[\s().-]*\d){9}/g) || [];
    for (const match of matches) {
      const normalized = normalizePhone(match.replace(/\D/g, ""));
      if (normalized) return normalized;
    }
  }
  return "";
}

function normalizePhone(digits) {
  let value = digits;
  if (value.startsWith("90") && value.length === 12) value = value.slice(2);
  if (value.startsWith("0") && value.length === 11) value = value.slice(1);
  if (value.length === 10 && value.startsWith("5")) return value;
  return "";
}

function detectTaxId(lines, firm) {
  for (const line of lines) {
    const upper = normalizeText(line);
    if (firm && (upper.includes(normalizeText(firm.name)) || upper.includes(normalizeText(firm.key)))) continue;

    const digits = line.replace(/\D/g, "");
    const hasTaxLabel = /\b(TC|TCKN|TC KIMLIK|VKN|VERGI|VERGI NO|VERGI NUMARASI)\b/.test(upper);
    const isBareValidTckn = digits.length === 11 && isValidTckn(digits);
    if (!hasTaxLabel && !isBareValidTckn) continue;

    if (digits.length === 11) {
      return { type: "person", raw: digits, value: digits, valid: isValidTckn(digits) };
    }
    if (digits.length === 10) {
      return { type: "company", raw: digits, value: digits, valid: isValidVkn(digits) };
    }
    return { type: "person", raw: "", value: DEFAULT_TAX_ID, valid: false };
  }
  return { type: "person", raw: "", value: DEFAULT_TAX_ID, valid: true };
}

function detectName(lines, firm, customerType) {
  const firmTerms = state.firms.flatMap((item) => [normalizeText(item.name), normalizeText(item.key)]);
  const issuerIndex = firm ? lines.findIndex((line) => {
    const normalized = normalizeText(line);
    return normalized.includes(normalizeText(firm.name)) || normalized.includes(normalizeText(firm.key));
  }) : -1;
  const candidates = lines.map((line, index) => ({ line, index, value: stripNameLabel(line) })).filter(({ line, index, value }) => {
    const normalized = normalizeText(value);
    if (normalized.length < 5) return false;
    if (/\d/.test(value)) return false;
    if (firmTerms.some((term) => normalized.includes(term))) return false;
    if (firm && normalized.includes(normalizeText(firm.name))) return false;
    if (isNoiseLine(line)) return false;
    if (isNameNoiseLine(line, customerType)) return false;
    const addressMatch = detectProvinceInLine(line);
    const appearsAfterIssuer = issuerIndex >= 0 && index > issuerIndex;
    if (addressMatch.city && !hasNameRoleMarker(line) && !appearsAfterIssuer && normalized.split(" ").length <= 3) return false;
    if (knownDistricts.has(normalized)) return false;
    return normalized.split(" ").filter((part) => part.length > 1).length >= 2;
  });

  candidates.sort((a, b) => {
    const roleDifference = nameRoleScore(b.line) - nameRoleScore(a.line);
    if (roleDifference) return roleDifference;
    const aAfterIssuer = issuerIndex >= 0 && a.index > issuerIndex ? 1 : 0;
    const bAfterIssuer = issuerIndex >= 0 && b.index > issuerIndex ? 1 : 0;
    return bAfterIssuer - aAfterIssuer || a.index - b.index;
  });
  return displayUpper(candidates[0]?.value || "");
}

function hasNameRoleMarker(line) {
  const normalized = normalizeText(line);
  return /\(\s*(?:G(?:\s*\.\s*O)?|O|GONDEREN)\s*\)|\s(?:G|O|R)(?:\s+VE\s+G)?\s*$/.test(normalized);
}

function nameRoleScore(line) {
  const normalized = normalizeText(line);
  if (/\(\s*O\s*\)|\sO\s*$/.test(normalized)) return 30;
  if (/\(\s*G\s*\.\s*O\s*\)|\sO\s+VE\s+G\s*$|\sG\s+O\s*$/.test(normalized)) return 20;
  if (/GONDEREN|\(\s*G\s*\)|\sG\s*$/.test(normalized)) return -20;
  return 0;
}

function stripNameLabel(line) {
  return String(line)
    .replace(/^(?:AD\s*SOYAD|ADI\s*SOYADI|ISIM|İSİM|MUSTERI|MÜŞTERİ|UNVAN|ÜNVAN|GÖNDEREN)\s*[:=-]?\s*/i, "")
    .replace(/\(\s*(?:G\s*\.?\s*[ÖO]|G|[ÖO]|GÖNDEREN)\s*\)/gi, "")
    .replace(/\s+(?:(?:G|[ÖO]|R)\s*(?:VE\s*)?){1,3}\.?$/i, "")
    .replace(/[*_`]+/g, "")
    .replace(/^[\s,;:-]+|[\s,;:-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isNameNoiseLine(line, customerType) {
  const normalized = normalizeText(line);
  if (/@/.test(line)) return true;
  if (/^(KANAL\s+YOK|GONDEREN\s+YOK)\b/.test(normalized)) return true;
  if (/^(GENEL\s+M\.?|GENEL\s+MERKEZ|F\.?\s*PLAKADAN|M\.?\s*TEKRARI|TEKRAR|TADILAT|YENI|PLAKA)\b/.test(normalized)) return true;
  if (customerType !== "company" && /\b(TEB|GARANTI|AKBANK|BANKA|BANKASI|HALKBANK|VAKIFBANK|ZIRAAT|DENIZBANK|QNB|ENPARA|YAPI\s+KREDI)\b/.test(normalized)) return true;
  return false;
}

function splitName(fullName) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return {
    firstName: parts.slice(0, -1).join(" "),
    lastName: parts.at(-1),
  };
}

function detectAddress(lines) {
  const candidates = lines
    .map((line, index) => ({ ...detectProvinceInLine(stripAddressLabel(line)), index }))
    .filter((candidate) => candidate.city)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  let city = candidates[0]?.city || "";
  let district = candidates[0]?.district || "";

  if (!district) {
    for (const line of lines) {
      const normalized = normalizeText(line);
      const details = districtAliases.get(normalized)
        || normalized.split(/\s+/).map((token) => districtAliases.get(token)).find(Boolean);
      if (details && (!city || !details.city || details.city === city)) {
        district = details.district;
        city = city || details.city;
        break;
      }
    }
  }

  if (city && !district) district = DEFAULT_DISTRICT;

  return {
    city,
    district,
    detected: Boolean(city && district),
  };
}

function stripAddressLabel(line) {
  return String(line).replace(/^(?:ADRES|IL(?:CE)?|İL(?:ÇE)?)\s*[:=-]?\s*/i, "").trim();
}

function detectProvinceInLine(line) {
  const prepared = String(line)
    .replace(/GAZ[Iİ]ANPTEP/gi, "GAZİANTEP")
    .replace(/\bG\s+ANTEP\b/gi, "GAZİANTEP")
    .replace(/[./]/g, " ");
  const rawTokens = prepared.split(/\s+/).filter(Boolean);
  const tokens = rawTokens.map(normalizeText);
  let city = "";
  let cityToken = "";

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (tokens[index + 1] === "YOLU") continue;
    if (provinceAliases.has(token)) {
      city = provinceAliases.get(token);
      cityToken = token;
      break;
    }
  }

  if (!city) return { city: "", district: "", score: 0 };

  const districtTokens = tokens
    .map((token, index) => ({ token, raw: rawTokens[index] }))
    .filter(({ token }) => token !== cityToken)
    .filter(({ token }) => !provinceAliases.has(token))
    .filter(({ token }) => !token.match(/^\d/))
    .filter(({ token }) => !addressNoiseTokens.has(token));

  const districtMatch = districtTokens
    .map(({ token }) => districtAliases.get(token))
    .find((details) => details && (!details.city || details.city === city));
  const genericDistrict = districtTokens.find(({ token }) => token.length > 1);

  return {
    city,
    district: districtMatch?.district || displayUpper(genericDistrict?.raw || ""),
    score: districtMatch ? 4 : genericDistrict ? 3 : 2,
  };
}

function detectTotal(lines) {
  const prices = [];
  lines.forEach((line, index) => {
    const normalized = normalizeText(line);
    if (/@/.test(line)) return;
    if (normalized.includes("TC") || normalized.includes("VKN")) return;
    if (isReferenceLine(line) || isPlateLine(line)) return;
    if (/\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/.test(line)) return;
    if (/\b\d{1,2}[:.]\d{2}(?::\d{2})?\b/.test(line)) return;
    if (detectPhone([line])) return;
    const matches = line.match(/\d[\d.,]*/g) || [];
    matches.forEach((match) => {
      const value = parseTurkishNumber(match);
      if (value >= 100 && value <= 99999) prices.push({ value, index, hasTl: /TL|₺/i.test(line) });
    });
  });

  if (!prices.length) return 0;
  return prices.sort((a, b) => Number(b.hasTl) - Number(a.hasTl)
    || Number(b.value < 10_000) - Number(a.value < 10_000)
    || b.index - a.index)[0].value;
}

function isReferenceLine(line) {
  const normalized = normalizeText(line);
  return /^\d{6}$/.test(line.trim()) || /^(REF|REFERANS)\b/.test(normalized);
}

function isNoiseLine(line) {
  const normalized = normalizeText(line);
  if (!normalized) return true;
  if (isSeparatorLine(line)) return true;
  if (isReferenceLine(line)) return true;
  if (isPlateLine(line)) return true;
  if (/\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/.test(line)) return true;
  if (/\b\d{1,2}[:.]\d{2}(?::\d{2})?\b/.test(line)) return true;
  if (/^\d+(\s*TL)?$/.test(normalized)) return true;
  if (/^(M\s+TEKRARI|PLAKA|TC|TCKN|VKN|YENI|YENİ)/.test(normalized)) return true;
  if (detectPhone([line])) return true;
  return false;
}

function parseTurkishNumber(value) {
  const clean = String(value).replace(/[^\d.,]/g, "");
  if (!clean) return 0;

  const lastComma = clean.lastIndexOf(",");
  const lastDot = clean.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    const decimalSeparator = lastComma > lastDot ? "," : ".";
    const thousandsSeparator = decimalSeparator === "," ? "." : ",";
    return Number(clean.replaceAll(thousandsSeparator, "").replace(decimalSeparator, "."));
  }

  const separator = lastComma >= 0 ? "," : lastDot >= 0 ? "." : "";
  if (!separator) return Number(clean);
  const parts = clean.split(separator);
  const isThousands = parts.length > 2 || (parts.length === 2 && parts[1].length === 3);
  return Number(isThousands ? parts.join("") : `${parts[0]}.${parts[1] || "0"}`);
}

function calculateTotals(gross, vatRate) {
  const total = Number(gross) || 0;
  const rate = Number(vatRate) || 0;
  const net = roundMoney(total / (1 + rate / 100));
  const vat = roundMoney(total - net);
  return { net, vat, gross: roundMoney(total) };
}

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function renderParsedTable() {
  if (!parsedDrafts.length) {
    el.parsedTableBody.innerHTML = `<tr><td colspan="9" class="muted">Kayıt yok.</td></tr>`;
    return;
  }

  el.parsedTableBody.innerHTML = parsedDrafts
    .map((draft) => {
      const statusClass = draft.warnings.length ? "warn" : "ok";
      return `<tr data-id="${draft.id}">
        <td><input type="checkbox" ${draft.selected ? "checked" : ""} /></td>
        <td><span class="chip ${statusClass}" title="${escapeHtml(draft.warnings.join(", "))}">${draft.warnings.length ? "Kontrol" : "Hazır"}</span></td>
        <td>${editable(draft.issuerKey, "issuerKey")}</td>
        <td>${editable(customerDisplayName(draft), "name")}</td>
        <td>${editable(draft.taxId, "taxId")}</td>
        <td>${editable([draft.district, draft.city].filter(Boolean).join("/"), "address")}</td>
        <td>${editable(draft.plate, "plate")}</td>
        <td>${editable(draft.phone, "phone")}</td>
        <td class="num">${editable(formatMoney(draft.total), "total")}</td>
      </tr>`;
    })
    .join("");
}

function editable(value, field) {
  return `<div class="editable" contenteditable="true" data-field="${field}">${escapeHtml(value || "")}</div>`;
}

function handleParsedEdit(event) {
  const target = event.target.closest("[data-field]");
  if (!target) return;
  const row = target.closest("tr");
  const draft = parsedDrafts.find((item) => item.id === row.dataset.id);
  if (!draft) return;

  const value = target.textContent.trim();
  const field = target.dataset.field;
  if (field === "name") {
    if (draft.customerType === "company") {
      draft.title = displayUpper(value);
    } else {
      const parts = splitName(value);
      draft.firstName = parts.firstName;
      draft.lastName = parts.lastName;
    }
  } else if (field === "taxId") {
    const taxId = value.replace(/\D/g, "");
    draft.taxId = taxId || DEFAULT_TAX_ID;
    draft.taxIdProvided = Boolean(taxId) && taxId !== DEFAULT_TAX_ID;
    draft.taxIdConfirmed = draft.taxId === DEFAULT_TAX_ID;
    if (taxId.length === 10) {
      draft.customerType = "company";
      draft.title = draft.title || customerDisplayName(draft);
    } else if (taxId.length === 11) {
      draft.customerType = "person";
    }
  } else if (field === "address") {
    const [district, city] = value.split("/").map((part) => displayUpper(part || ""));
    draft.district = district;
    draft.city = city;
    draft.addressDetected = Boolean(district && city);
  } else if (field === "total") {
    draft.total = parseTurkishNumber(value);
    Object.assign(draft, calculateTotals(draft.total, draft.vatRate));
  } else if (field === "plate") {
    draft.plate = detectPlate([value]);
  } else if (field === "phone") {
    draft.phone = normalizePhone(value.replace(/\D/g, ""));
  } else if (field === "issuerKey") {
    draft.issuerKey = displayUpper(value);
  } else {
    draft[field] = value;
  }
  revalidateDrafts(parsedDrafts);
}

function handleParsedCheck(event) {
  const row = event.target.closest("tr");
  const draft = parsedDrafts.find((item) => item.id === row?.dataset.id);
  if (draft) draft.selected = event.target.checked;
}

function validateDraft(draft) {
  const warnings = [...new Set(Array.isArray(draft.sourceWarnings) ? draft.sourceWarnings : [])];
  const issuer = issuerDetailsFromDraft(draft);
  if (!draft.issueDate) warnings.push("Fatura tarihi bulunamadı");
  if (!draft.issuerKey) warnings.push("Firma bulunamadı");
  if (!issuer.issuerName) warnings.push("Kesen firma ünvanı yok");
  if (!issuer.issuerVkn) warnings.push("Kesen firma VKN yok");
  else if (!isValidVkn(issuer.issuerVkn)) warnings.push("Kesen firma VKN kontrol et");
  if (!issuer.issuerTaxOffice) warnings.push("Kesen firma vergi dairesi yok");
  if (draft.customerType === "company" && !draft.title) warnings.push("Alıcı unvanı bulunamadı");
  if (draft.customerType !== "company" && (!draft.firstName || !draft.lastName)) warnings.push("Ad soyad bulunamadı");
  if (!draft.total) warnings.push("Fiyat bulunamadı");
  if (draft.phone && !normalizePhone(String(draft.phone).replace(/\D/g, ""))) warnings.push("Telefon kontrol et");
  if (draft.addressDetected === false || !draft.city || !draft.district) warnings.push("Adres bulunamadı");
  if (!draft.taxId) warnings.push("TC/VKN yok");
  if (draft.taxId === DEFAULT_TAX_ID && draft.taxIdProvided !== true && draft.taxIdConfirmed !== true) warnings.push("TC/VKN yok, 11111111111 kullanılacak");
  if (draft.taxId && draft.taxId !== DEFAULT_TAX_ID) {
    const valid = draft.taxId.length === 10 ? isValidVkn(draft.taxId) : draft.taxId.length === 11 ? isValidTckn(draft.taxId) : false;
    if (!valid) warnings.push("TC/VKN kontrol et");
  }
  if (draft.duplicate) warnings.push("Mükerrer kayıt");
  return [...new Set(warnings)];
}

function invoiceFingerprint(item) {
  if (item.sourceKey) return String(item.sourceKey).toLocaleUpperCase("tr-TR");
  const issuer = normalizeText(item.issuerKey || "");
  const issueDate = item.issueDate || "";
  const reference = String(item.sourceReference || "").replace(/\D/g, "");
  if (issuer && reference) return `${issuer}|${issueDate}|REF:${reference}`;

  const taxId = String(item.taxId || "").replace(/\D/g, "");
  const identity = taxId && taxId !== DEFAULT_TAX_ID ? taxId : normalizeText(customerDisplayName(item));
  const plate = normalizeText(item.plate || "").replace(/\s/g, "");
  const total = roundMoney(item.total || 0).toFixed(2);
  if (!issuer || !issueDate || (!identity && !plate) || Number(total) <= 0) return "";
  return `${issuer}|${issueDate}|${identity}|${plate}|${total}`;
}

function revalidateDrafts(drafts) {
  const seen = new Set(state.invoices.map(invoiceFingerprint).filter(Boolean));
  drafts.forEach((draft) => {
    const fingerprint = invoiceFingerprint(draft);
    draft.duplicate = Boolean(fingerprint && seen.has(fingerprint));
    if (fingerprint && !draft.duplicate) seen.add(fingerprint);
    draft.warnings = validateDraft(draft);
    draft.status = draft.warnings.length ? "Kontrol" : "Hazır";
  });
}

function saveSelectedDrafts() {
  revalidateDrafts(parsedDrafts);
  renderParsedTable();
  const selected = parsedDrafts.filter((draft) => draft.selected);
  if (!selected.length) {
    toast("Seçili kayıt yok.");
    return;
  }

  const duplicates = selected.filter((draft) => draft.duplicate);
  const candidates = selected.filter((draft) => !draft.duplicate);
  if (!candidates.length) {
    toast(`${duplicates.length} mükerrer kayıt taslaklara aktarılmadı.`);
    return;
  }

  const invoices = candidates.map((draft, index) => createInvoiceRecord(draft, index));
  state.invoices.unshift(...invoices);
  saveState();
  parsedDrafts = parsedDrafts.filter((draft) => !candidates.some((candidate) => candidate.id === draft.id));
  revalidateDrafts(parsedDrafts);
  renderParsedTable();
  renderArchive();
  renderStats();
  el.saveParsedBtn.disabled = parsedDrafts.length === 0;
  toast(duplicates.length
    ? `${invoices.length} taslak kaydedildi, ${duplicates.length} mükerrer kayıt atlandı.`
    : `${invoices.length} fatura taslağı kaydedildi.`);
}

function saveManualInvoice(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(el.manualForm).entries());
  const taxId = data.taxId?.trim() || DEFAULT_TAX_ID;
  const existingInvoice = editingInvoiceId && state.invoices.find((invoice) => invoice.id === editingInvoiceId);
  const totals = calculateTotals(data.total, data.vatRate);
  const issuerDetails = issuerDetailsFromDraft({
    issuerKey: data.issuerKey,
    issuerName: data.issuerName,
    issuerVkn: data.issuerVkn,
    issuerTaxOffice: data.issuerTaxOffice,
    issuerAddress: data.issuerAddress,
  });
  const draft = {
    issueDate: data.issueDate,
    issueTime: data.issueTime,
    invoiceType: data.invoiceType,
    issuerKey: data.issuerKey,
    ...issuerDetails,
    customerType: data.customerType,
    taxId,
    taxIdProvided: taxId !== DEFAULT_TAX_ID,
    taxIdConfirmed: taxId === DEFAULT_TAX_ID,
    title: displayUpper(data.title),
    firstName: displayUpper(data.firstName),
    lastName: displayUpper(data.lastName),
    taxOffice: displayUpper(data.taxOffice),
    city: displayUpper(data.city) || DEFAULT_CITY,
    district: displayUpper(data.district) || DEFAULT_DISTRICT,
    serviceName: data.serviceName || SERVICE_NAME,
    quantity: Number(data.quantity) || 1,
    unit: data.unit || "Adet",
    total: totals.gross,
    vatRate: Number(data.vatRate) || DEFAULT_VAT_RATE,
    net: totals.net,
    vat: totals.vat,
    plate: displayUpper(data.plate),
    phone: normalizePhone((data.phone || "").replace(/\D/g, "")) || data.phone,
    warnings: [],
  };
  draft.warnings = validateDraft(draft);
  syncManualIssuerFirm();

  if (existingInvoice) {
    Object.assign(existingInvoice, draft, {
      status: draft.warnings.length ? "Kontrol" : "Hazır",
      gibStatus: "Entegratör bekliyor",
      updatedAt: new Date().toISOString(),
    });
    editingInvoiceId = null;
    el.manualSubmitLabel.textContent = "Faturayı Kaydet";
  } else {
    state.invoices.unshift(createInvoiceRecord(draft));
  }
  saveState();
  renderArchive();
  renderStats();
  toast(existingInvoice ? "Fatura taslağı güncellendi." : "Fatura taslağı kaydedildi.");
  switchView("archiveView");
}

function createInvoiceRecord(draft, sequenceOffset = 0) {
  const createdAt = new Date().toISOString();
  const issuerDetails = issuerDetailsFromDraft(draft);
  const normalizedDraft = { ...draft, ...issuerDetails };
  const warnings = validateDraft(normalizedDraft);
  return {
    ...normalizedDraft,
    warnings,
    id: crypto.randomUUID(),
    localNo: nextLocalNo(sequenceOffset),
    officialNo: "",
    uuid: crypto.randomUUID(),
    status: warnings.length ? "Kontrol" : "Hazır",
    createdAt,
    gibStatus: "Entegratör bekliyor",
  };
}

function setManualCustomerType(type) {
  el.manualForm.customerType.value = type;
  $$(".segmented [data-customer-type]").forEach((button) => {
    button.classList.toggle("active", button.dataset.customerType === type);
  });
  $$(".person-only").forEach((node) => node.classList.toggle("hidden", type !== "person"));
  $$(".company-only").forEach((node) => node.classList.toggle("hidden", type !== "company"));
}

function updateManualTotals() {
  const total = Number(el.manualForm.total.value || 0);
  const vatRate = Number(el.manualForm.vatRate.value || DEFAULT_VAT_RATE);
  const totals = calculateTotals(total, vatRate);
  el.manualNet.textContent = formatCurrency(totals.net);
  el.manualVat.textContent = formatCurrency(totals.vat);
  el.manualGross.textContent = formatCurrency(totals.gross);
}

function renderArchive() {
  const invoices = filteredInvoices();
  const visibleIds = new Set(invoices.map((invoice) => invoice.id));
  const selectedVisibleCount = [...selectedInvoiceIds].filter((id) => visibleIds.has(id)).length;
  el.archiveSummary.textContent = `${invoices.length} kayıt${selectedVisibleCount ? ` · ${selectedVisibleCount} seçili` : ""}`;
  el.selectAllInvoices.checked = invoices.length > 0 && selectedVisibleCount === invoices.length;
  el.selectAllInvoices.indeterminate = selectedVisibleCount > 0 && selectedVisibleCount < invoices.length;
  updateSubmissionButton();
  if (!invoices.length) {
    el.invoiceTableBody.innerHTML = `<tr><td colspan="10" class="muted">Kayıt yok.</td></tr>`;
    return;
  }

  el.invoiceTableBody.innerHTML = invoices
    .map((invoice) => {
      const chipClass = invoice.status === "Hazır" || invoice.status === "Resmi Kesildi" ? "ok" : invoice.status === "GİB Taslağı" || invoice.status === "GİB Test Taslağı" ? "info" : invoice.status === "Kontrol" || invoice.status === "GİB Kontrol" ? "warn" : "danger";
      const canCreateGibDraft = invoice.status === "Hazır";
      return `<tr data-id="${invoice.id}">
        <td><input class="invoice-select" type="checkbox" aria-label="Faturayı seç" ${selectedInvoiceIds.has(invoice.id) ? "checked" : ""} /></td>
        <td>${formatDate(invoice.issueDate)}</td>
        <td>${escapeHtml(invoice.officialNo || invoice.localNo)}</td>
        <td><span class="chip ${chipClass}">${escapeHtml(invoice.status)}</span></td>
        <td>${escapeHtml(firmName(invoice.issuerKey))}</td>
        <td>${escapeHtml(customerDisplayName(invoice))}</td>
        <td>${escapeHtml(invoice.district)}/${escapeHtml(invoice.city)}</td>
        <td>${escapeHtml(invoice.plate || "")}</td>
        <td class="num">${formatCurrency(invoice.total)}</td>
        <td>
          <div class="row-actions">
            <button data-action="view" title="Görüntüle"><i data-lucide="eye"></i></button>
            <button data-action="edit" title="Düzenle"><i data-lucide="pencil"></i></button>
            <button data-action="pdf" title="PDF indir"><i data-lucide="file-down"></i></button>
            <button data-action="send" title="GİB Portalında taslak oluştur" ${canCreateGibDraft ? "" : "disabled"}><i data-lucide="send"></i></button>
            <button data-action="delete" title="Sil"><i data-lucide="trash-2"></i></button>
          </div>
        </td>
      </tr>`;
    })
    .join("");

  if (window.lucide) lucide.createIcons();
}

function updateSubmissionButton() {
  const count = selectedInvoiceIds.size;
  el.queueSelectedBtn.disabled = count === 0;
  el.deleteSelectedBtn.disabled = count === 0;
  el.queueSelectedLabel.textContent = count ? `${count} GİB Taslağı Oluştur` : "GİB Taslağı Oluştur";
  el.deleteSelectedLabel.textContent = count ? `${count} Kaydı Sil` : "Seçilenleri Sil";
}

function handleSelectAllInvoices(event) {
  const invoices = filteredInvoices();
  invoices.forEach((invoice) => {
    if (event.target.checked) selectedInvoiceIds.add(invoice.id);
    else selectedInvoiceIds.delete(invoice.id);
  });
  renderArchive();
}

function handleInvoiceSelection(event) {
  const checkbox = event.target.closest(".invoice-select");
  if (!checkbox) return;
  const id = checkbox.closest("tr").dataset.id;
  if (checkbox.checked) selectedInvoiceIds.add(id);
  else selectedInvoiceIds.delete(id);
  renderArchive();
}

function openGibDialog(ids) {
  const invoices = ids.map((id) => state.invoices.find((invoice) => invoice.id === id)).filter(Boolean);
  if (!invoices.length) {
    toast("GİB taslağı oluşturulacak fatura seçin.");
    return;
  }
  if (invoices.some((invoice) => invoice.status !== "Hazır")) {
    toast("Yalnızca Hazır durumundaki faturalar GİB taslağına aktarılabilir.");
    return;
  }
  const groups = groupGibInvoices(invoices);
  if (groups.some((group) => !group.firm)) {
    toast("Faturayı kesen firma bulunamadı.");
    return;
  }

  pendingGibInvoiceIds = invoices.map((invoice) => invoice.id);
  el.gibFirmName.textContent = groups.length === 1 ? groups[0].firm.name : `${groups.length} firma`;
  el.gibInvoiceCount.textContent = String(invoices.length);
  el.gibEnvironment.textContent = gibPortalEnvironment;
  el.gibCredentialGroups.innerHTML = groups.map(({ firm, invoices: firmInvoices }) => `
    <section class="gib-credential-group" data-firm-key="${escapeHtml(firm.key)}">
      <div class="gib-credential-head">
        <strong>${escapeHtml(firm.name)}</strong>
        <span>${firmInvoices.length} fatura</span>
      </div>
      <div class="gib-credential-fields">
        <label>
          <span>GİB Kullanıcı Kodu</span>
          <input class="gib-user-code" autocomplete="username" required />
        </label>
        <label>
          <span>GİB Parolası</span>
          <input class="gib-password" type="password" autocomplete="current-password" required />
        </label>
      </div>
    </section>`).join("");
  el.gibFormStatus.textContent = gibPortalEnvironment === "TEST" ? "Test ortamında yalnızca deneme taslağı oluşturulur." : "Canlı ortam: taslaklar resmî Portal hesabında oluşur.";
  el.gibDialog.showModal();
  $(".gib-user-code", el.gibCredentialGroups)?.focus();
}

function closeGibDialog() {
  void releaseGibTestSessions();
  pendingGibInvoiceIds = [];
  el.gibDialog.close();
}

function groupGibInvoices(invoices) {
  const grouped = new Map();
  invoices.forEach((invoice) => {
    if (!grouped.has(invoice.issuerKey)) grouped.set(invoice.issuerKey, []);
    grouped.get(invoice.issuerKey).push(invoice);
  });
  return [...grouped.entries()].map(([firmKey, firmInvoices]) => ({
    firm: state.firms.find((firm) => firm.key === firmKey),
    invoices: firmInvoices,
  }));
}

function pendingGibGroups() {
  const invoices = pendingGibInvoiceIds
    .map((id) => state.invoices.find((invoice) => invoice.id === id))
    .filter(Boolean);
  return groupGibInvoices(invoices);
}

function gibCredentialRow(firmKey) {
  return $$(".gib-credential-group", el.gibCredentialGroups)
    .find((row) => row.dataset.firmKey === firmKey);
}

async function releaseGibTestSessions() {
  const sessionIds = [...gibTestSessionIds.values()];
  gibTestSessionIds = new Map();
  await Promise.all(sessionIds.map(async (sessionId) => {
    try {
      await fetch("/api/gib/test-user", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ sessionId }),
      });
    } catch {
      // The short-lived server session will be pruned automatically.
    }
  }));
}

async function loadGibTestUser() {
  el.gibTestUserBtn.disabled = true;
  const groups = pendingGibGroups();
  el.gibFormStatus.textContent = `${groups.length} firma için GİB test kullanıcısı hazırlanıyor...`;
  try {
    await releaseGibTestSessions();
    for (const { firm } of groups) {
      const response = await fetch("/api/gib/test-user", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "GİB test kullanıcısı alınamadı.");
      gibTestSessionIds.set(firm.key, result.sessionId);
      const row = gibCredentialRow(firm.key);
      $(".gib-user-code", row).value = result.userCode;
      $(".gib-password", row).value = result.password;
    }
    el.gibFormStatus.textContent = "Geçici test kullanıcıları hazır. Yalnızca örnek verilerle devam edin.";
    toast(`${groups.length} firma için GİB test kullanıcısı hazırlandı.`);
  } catch (error) {
    el.gibFormStatus.textContent = error instanceof Error ? error.message : "GİB test kullanıcısı alınamadı.";
  } finally {
    el.gibTestUserBtn.disabled = false;
  }
}

async function submitGibDrafts(event) {
  event.preventDefault();
  if (!pendingGibInvoiceIds.length) return;
  const groups = pendingGibGroups();
  el.gibSubmitBtn.disabled = true;
  el.gibSubmitLabel.textContent = "Bağlanıyor...";
  el.gibFormStatus.textContent = `${pendingGibInvoiceIds.length} fatura GİB Portalına hazırlanıyor.`;

  try {
    const allResults = [];
    let testMismatchCount = 0;
    for (let index = 0; index < groups.length; index += 1) {
      const { firm, invoices } = groups[index];
      const row = gibCredentialRow(firm.key);
      const userCode = $(".gib-user-code", row)?.value.trim() || "";
      const password = $(".gib-password", row)?.value || "";
      el.gibFormStatus.textContent = `${firm.name}: ${invoices.length} fatura gönderiliyor (${index + 1}/${groups.length}).`;

      try {
        const response = await fetch("/api/gib/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            firmKey: firm.key,
            userCode,
            password,
            testSessionId: gibTestSessionIds.get(firm.key) || "",
            invoiceIds: invoices.map((invoice) => invoice.id),
          }),
        });
        const result = await response.json().catch(() => ({}));
        if (result.accountMismatch && result.environment === "TEST") testMismatchCount += 1;
        if (response.ok) {
          allResults.push(...result.results);
        } else if (result.results?.length) {
          allResults.push(...result.results);
        } else {
          const message = result.error || `${firm.name} taslakları oluşturulamadı.`;
          allResults.push(...invoices.map((invoice) => ({ id: invoice.id, ok: false, error: message })));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : `${firm.name} GİB bağlantısı tamamlanamadı.`;
        allResults.push(...invoices.map((invoice) => ({ id: invoice.id, ok: false, error: message })));
      }
    }

    const succeeded = allResults.filter((item) => item.ok);
    const failed = allResults.filter((item) => !item.ok);
    const requiresReview = failed.filter((item) => item.requiresReview);
    [...succeeded, ...requiresReview].forEach((item) => selectedInvoiceIds.delete(item.id));
    await hydrateServerState();
    if (succeeded.length || requiresReview.length) {
      gibTestSessionIds = new Map();
      closeGibDialog();
      const mismatchNote = testMismatchCount ? " Test hesabı VKN'si farklı olduğu için eşleşme yalnızca canlı ortamda zorunlu tutulacak." : "";
      const reviewNote = requiresReview.length ? ` ${requiresReview.length} kayıt Portal kontrolüne alındı ve tekrar gönderime kapatıldı.` : "";
      const hardFailures = failed.length - requiresReview.length;
      toast(`${succeeded.length} GİB ${gibPortalEnvironment === "TEST" ? "test " : ""}taslağı doğrulandı.${reviewNote}${hardFailures ? ` ${hardFailures} kayıt başarısız.` : ""}${mismatchNote}`);
    } else {
      el.gibFormStatus.textContent = failed.map((item) => item.error).join(" · ") || "Taslak oluşturulamadı.";
    }
  } catch (error) {
    el.gibFormStatus.textContent = error instanceof Error ? error.message : "GİB bağlantısı tamamlanamadı.";
  } finally {
    await releaseGibTestSessions();
    $$(".gib-password", el.gibCredentialGroups).forEach((input) => { input.value = ""; });
    el.gibSubmitBtn.disabled = false;
    el.gibSubmitLabel.textContent = "Taslakları Oluştur";
  }
}

function filteredInvoices() {
  const startDate = el.archiveStartDate.value;
  const endDate = el.archiveEndDate.value;
  const firm = el.archiveFirmFilter.value;
  const search = normalizeText(el.archiveSearch.value || "");
  return state.invoices.filter((invoice) => {
    if (startDate && invoice.issueDate < startDate) return false;
    if (endDate && invoice.issueDate > endDate) return false;
    if (firm && invoice.issuerKey !== firm) return false;
    if (search) {
      const haystack = normalizeText([
        customerDisplayName(invoice),
        invoice.plate,
        invoice.phone,
        invoice.taxId,
        invoice.localNo,
        invoice.officialNo,
      ].join(" "));
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
}

function handleInvoiceAction(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const row = button.closest("tr");
  const invoice = state.invoices.find((item) => item.id === row.dataset.id);
  if (!invoice) return;

  if (button.dataset.action === "view") openInvoice(invoice);
  if (button.dataset.action === "edit") editInvoice(invoice);
  if (button.dataset.action === "pdf") downloadInvoicePdf(invoice);
  if (button.dataset.action === "send") openGibDialog([invoice.id]);
  if (button.dataset.action === "delete") deleteInvoice(invoice.id);
}

function editInvoice(invoice) {
  if (!["Hazır", "Kontrol"].includes(invoice.status)) {
    toast("Gönderim kuyruğundaki veya resmi kesilmiş faturalar düzenlenemez.");
    return;
  }

  const fields = el.manualForm.elements;
  const issuerDetails = issuerDetailsFromDraft(invoice);
  const values = {
    issueDate: invoice.issueDate,
    issueTime: invoice.issueTime,
    issuerKey: invoice.issuerKey,
    ...issuerDetails,
    invoiceType: invoice.invoiceType,
    taxId: invoice.taxId,
    title: invoice.title,
    firstName: invoice.firstName,
    lastName: invoice.lastName,
    taxOffice: invoice.taxOffice,
    city: invoice.city,
    district: invoice.district,
    serviceName: invoice.serviceName,
    quantity: invoice.quantity,
    unit: invoice.unit,
    total: invoice.total,
    vatRate: invoice.vatRate,
    plate: invoice.plate,
    phone: invoice.phone,
  };
  Object.entries(values).forEach(([name, value]) => {
    if (fields[name]) fields[name].value = value ?? "";
  });
  setManualCustomerType(invoice.customerType || "person");
  editingInvoiceId = invoice.id;
  el.manualSubmitLabel.textContent = "Faturayı Güncelle";
  updateManualTotals();
  switchView("manualView");
}

function openInvoice(invoice) {
  activeInvoiceId = invoice.id;
  el.invoicePreview.innerHTML = invoiceHtml(invoice);
  el.invoiceDialog.showModal();
}

function deleteInvoice(id) {
  const invoice = state.invoices.find((item) => item.id === id);
  if (invoice?.status === "Resmi Kesildi") {
    toast("Resmi kesilmiş fatura silinemez; iptal süreci uygulanmalıdır.");
    return;
  }
  if (!window.confirm("Bu fatura taslağı silinsin mi?")) return;
  state.invoices = state.invoices.filter((invoice) => invoice.id !== id);
  selectedInvoiceIds.delete(id);
  saveState();
  renderArchive();
  renderStats();
  toast("Fatura kaydı silindi.");
}

function deleteSelectedInvoices() {
  const selected = state.invoices.filter((invoice) => selectedInvoiceIds.has(invoice.id));
  if (!selected.length) {
    toast("Silinecek fatura kaydı seçin.");
    return;
  }

  const blocked = selected.filter((invoice) => invoice.status === "Resmi Kesildi");
  const deletable = selected.filter((invoice) => invoice.status !== "Resmi Kesildi");
  if (!deletable.length) {
    toast("Resmi kesilmiş faturalar toplu olarak silinemez.");
    return;
  }

  const blockedNote = blocked.length ? ` ${blocked.length} resmi fatura korunacak.` : "";
  if (!window.confirm(`${deletable.length} fatura kaydı silinsin mi?${blockedNote}`)) return;

  const deletableIds = new Set(deletable.map((invoice) => invoice.id));
  state.invoices = state.invoices.filter((invoice) => !deletableIds.has(invoice.id));
  deletableIds.forEach((id) => selectedInvoiceIds.delete(id));
  saveState();
  renderArchive();
  renderStats();
  toast(`${deletable.length} fatura kaydı silindi.${blockedNote}`);
}

function invoiceHtml(invoice) {
  const issuer = issuerDetailsFromDraft(invoice);
  return `<article class="invoice-paper" id="printableInvoice">
    <div class="invoice-title">
      <div>
        <h3>e-Arşiv Fatura Taslağı</h3>
        <div class="muted">${escapeHtml(invoice.gibStatus || "Entegratör bekliyor")}</div>
      </div>
      <div>
        <div class="kv"><span>No</span><strong>${escapeHtml(invoice.officialNo || invoice.localNo)}</strong></div>
        <div class="kv"><span>UUID</span><span>${escapeHtml(invoice.uuid)}</span></div>
      </div>
    </div>

    <div class="invoice-grid">
      <section class="invoice-box">
        <h4>Satıcı</h4>
        <div class="kv"><span>Firma</span><strong>${escapeHtml(issuer.issuerName || invoice.issuerKey)}</strong></div>
        <div class="kv"><span>VKN</span><span>${escapeHtml(issuer.issuerVkn || "-")}</span></div>
        <div class="kv"><span>Vergi Dairesi</span><span>${escapeHtml(issuer.issuerTaxOffice || "-")}</span></div>
        <div class="kv"><span>Adres</span><span>${escapeHtml(issuer.issuerAddress || "-")}</span></div>
      </section>
      <section class="invoice-box">
        <h4>Alıcı</h4>
        <div class="kv"><span>VKN/TCKN</span><strong>${escapeHtml(invoice.taxId || DEFAULT_TAX_ID)}</strong></div>
        <div class="kv"><span>Ad/Ünvan</span><span>${escapeHtml(customerDisplayName(invoice))}</span></div>
        <div class="kv"><span>Vergi Dairesi</span><span>${escapeHtml(invoice.taxOffice || "-")}</span></div>
        <div class="kv"><span>Adres</span><span>${escapeHtml(invoice.district)}/${escapeHtml(invoice.city)}</span></div>
      </section>
      <section class="invoice-box">
        <h4>Fatura</h4>
        <div class="kv"><span>Tarih</span><span>${formatDate(invoice.issueDate)}</span></div>
        <div class="kv"><span>Saat</span><span>${escapeHtml(invoice.issueTime || "")}</span></div>
        <div class="kv"><span>Tip</span><span>${escapeHtml(invoice.invoiceType || "SATIŞ")}</span></div>
        <div class="kv"><span>Para Birimi</span><span>Türk Lirası</span></div>
      </section>
      <section class="invoice-box">
        <h4>Not</h4>
        <div class="invoice-note">${escapeHtml(invoiceNote(invoice))}</div>
      </section>
    </div>

    <table class="invoice-lines">
      <thead>
        <tr>
          <th>Mal/Hizmet</th>
          <th class="num">Miktar</th>
          <th>Birim</th>
          <th class="num">Birim Fiyat</th>
          <th class="num">KDV</th>
          <th class="num">Toplam</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${escapeHtml(invoice.serviceName || SERVICE_NAME)}</td>
          <td class="num">${invoice.quantity || 1}</td>
          <td>${escapeHtml(invoice.unit || "Adet")}</td>
          <td class="num">${formatCurrency(invoice.net)}</td>
          <td class="num">${formatCurrency(invoice.vat)}</td>
          <td class="num">${formatCurrency(invoice.total)}</td>
        </tr>
      </tbody>
    </table>
  </article>`;
}

function invoiceNote(invoice) {
  return [invoice.plate, invoice.phone].filter(Boolean).join("\n");
}

async function downloadInvoicePdf(invoice) {
  const html = invoiceHtml(invoice);
  const wrapper = document.createElement("div");
  wrapper.style.position = "fixed";
  wrapper.style.left = "-9999px";
  wrapper.style.top = "0";
  wrapper.style.width = "900px";
  wrapper.innerHTML = html;
  document.body.appendChild(wrapper);

  const filename = `${invoice.officialNo || invoice.localNo}-${slug(customerDisplayName(invoice))}.pdf`;
  try {
    if (!window.html2pdf) throw new Error("PDF library missing");
    await html2pdf()
      .set({
        margin: 8,
        filename,
        image: { type: "jpeg", quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
      })
      .from(wrapper.firstElementChild)
      .save();
  } catch {
    const printWindow = window.open("", "_blank");
    printWindow.document.write(`<!doctype html><html><head><title>${filename}</title><link rel="stylesheet" href="styles.css"></head><body>${html}<script>window.onload=()=>window.print();<\/script></body></html>`);
    printWindow.document.close();
  } finally {
    wrapper.remove();
  }
}

function exportArchiveCsv() {
  const rows = filteredInvoices();
  if (!rows.length) {
    toast("Dışa aktarılacak kayıt yok.");
    return;
  }

  const headers = ["Tarih", "No", "Durum", "Firma", "Alici", "TCKN/VKN", "Adres", "Plaka", "Telefon", "Matrah", "KDV", "Toplam"];
  const csvRows = rows.map((invoice) => [
    invoice.issueDate,
    invoice.officialNo || invoice.localNo,
    invoice.status,
    firmName(invoice.issuerKey),
    customerDisplayName(invoice),
    invoice.taxId,
    `${invoice.district}/${invoice.city}`,
    invoice.plate,
    invoice.phone,
    formatMoney(invoice.net),
    formatMoney(invoice.vat),
    formatMoney(invoice.total),
  ]);
  const csv = [headers, ...csvRows].map((row) => row.map(csvEscape).join(";")).join("\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  const startDate = el.archiveStartDate.value || "baslangic";
  const endDate = el.archiveEndDate.value || "bitis";
  link.download = `faturalar-${startDate}-${endDate}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function renderFirms() {
  el.firmList.innerHTML = state.firms
    .map((firm) => `<div class="firm-row" data-key="${escapeHtml(firm.key)}">
      <label><span>Kısa Ad</span><input data-field="name" value="${escapeAttr(firm.name)}" /></label>
      <label><span>Resmî Ünvan</span><input data-field="title" value="${escapeAttr(firm.title || "")}" /></label>
      <label><span>VKN</span><input data-field="vkn" inputmode="numeric" maxlength="10" value="${escapeAttr(firm.vkn)}" /></label>
      <label><span>Vergi Dairesi</span><input data-field="taxOffice" value="${escapeAttr(firm.taxOffice)}" /></label>
      <label><span>Adres (Opsiyonel)</span><input data-field="address" value="${escapeAttr(firm.address)}" /></label>
      <button data-action="delete-firm" title="Sil"><i data-lucide="trash-2"></i></button>
    </div>`)
    .join("");
  if (window.lucide) lucide.createIcons();
}

function addFirm() {
  const key = `FIRMA${state.firms.length + 1}`;
  state.firms.push({ key, name: key, title: "", vkn: "", taxOffice: "", address: "" });
  saveState();
  renderFirmOptions();
  renderFirms();
}

function handleFirmEdit(event) {
  const input = event.target.closest("input[data-field]");
  if (!input) return;
  const row = input.closest(".firm-row");
  const firm = state.firms.find((item) => item.key === row.dataset.key);
  if (!firm) return;

  firm[input.dataset.field] = input.dataset.field === "name" || input.dataset.field === "title" ? displayUpper(input.value) : input.value.trim();
  saveState();
  renderFirmOptions();
  if (el.manualFirmSelect.value === firm.key) updateManualIssuerFields();
}

function handleFirmDelete(event) {
  const button = event.target.closest("button[data-action='delete-firm']");
  if (!button) return;
  const key = button.closest(".firm-row").dataset.key;
  if (state.firms.length <= 1) {
    toast("En az bir firma kalmalı.");
    return;
  }
  state.firms = state.firms.filter((firm) => firm.key !== key);
  saveState();
  renderFirmOptions();
  updateManualIssuerFields();
  renderFirms();
}

function customerDisplayName(item) {
  if (item.customerType === "company" && item.title) return item.title;
  return [item.firstName, item.lastName].filter(Boolean).join(" ");
}

function firmName(key) {
  return state.firms.find((firm) => firm.key === key)?.name || key || "";
}

function currentTime() {
  return new Date().toTimeString().slice(0, 8);
}

function localDateValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function nextLocalNo(offset = 0) {
  const prefix = `YRL${new Date().getFullYear()}`;
  const currentMax = state.invoices.reduce((maximum, invoice) => {
    const value = String(invoice.localNo || "");
    if (!value.startsWith(prefix)) return maximum;
    const sequence = Number(value.slice(prefix.length));
    return Number.isInteger(sequence) ? Math.max(maximum, sequence) : maximum;
  }, 0);
  return `${prefix}${String(currentMax + 1 + offset).padStart(9, "0")}`;
}

function formatDate(value) {
  if (!value) return "";
  const [year, month, day] = value.split("-");
  return `${day}.${month}.${year}`;
}

function formatCurrency(value) {
  return `${formatMoney(value)} TL`;
}

function formatMoney(value) {
  return new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function normalizeText(value) {
  return String(value || "")
    .toLocaleUpperCase("tr-TR")
    .replace(/İ/g, "I")
    .replace(/İ/g, "I")
    .replace(/Ğ/g, "G")
    .replace(/Ü/g, "U")
    .replace(/Ş/g, "S")
    .replace(/Ö/g, "O")
    .replace(/Ç/g, "C")
    .replace(/[^\w\s.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function displayUpper(value) {
  return String(value || "").toLocaleUpperCase("tr-TR").replace(/\s+/g, " ").trim();
}

function isValidTckn(value) {
  if (!/^[1-9]\d{10}$/.test(value)) return false;
  const digits = value.split("").map(Number);
  const odd = digits[0] + digits[2] + digits[4] + digits[6] + digits[8];
  const even = digits[1] + digits[3] + digits[5] + digits[7];
  const digit10 = ((odd * 7 - even) % 10 + 10) % 10;
  const digit11 = digits.slice(0, 10).reduce((sum, digit) => sum + digit, 0) % 10;
  return digits[9] === digit10 && digits[10] === digit11;
}

function isValidVkn(value) {
  if (!/^\d{10}$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const tmp = (Number(value[i]) + 9 - i) % 10;
    const calculated = tmp === 0 ? 0 : (tmp * 2 ** (9 - i)) % 9 || 9;
    sum += calculated;
  }
  return (10 - (sum % 10)) % 10 === Number(value[9]);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, "&#096;");
}

function csvEscape(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function slug(value) {
  return normalizeText(value).replace(/\s+/g, "-").toLowerCase() || "fatura";
}

function toast(message) {
  el.toast.textContent = message;
  el.toast.classList.add("visible");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.toast.classList.remove("visible"), 2400);
}

init();
