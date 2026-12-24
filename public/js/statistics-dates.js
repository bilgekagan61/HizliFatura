// İstatistiklerin tarih aralığını Türkiye saat dilimine göre doğrular.
const istanbulDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit",
});

export function statisticsToday(now = new Date()) {
  return istanbulDate.format(now);
}

export function statisticsDateError(start, end, today = statisticsToday()) {
  for (const value of [start, end]) {
    if (!value) continue;
    const date = new Date(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000") ||
        !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      return "Geçerli bir tarih girin.";
    }
  }
  if (end && end > today) return "Bitiş tarihi bugünden sonra olamaz.";
  if (start && start > (end || today)) return "Başlangıç tarihi bitiş tarihinden sonra olamaz.";
  return "";
}
