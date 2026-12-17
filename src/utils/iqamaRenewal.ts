export function addCalendarMonths(dateValue: string, months: number): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue.slice(0, 10));
  if (!match || !Number.isInteger(months)) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1000 || month < 1 || month > 12) return null;

  const daysInMonth = (targetYear: number, targetMonth: number) => {
    if (targetMonth === 2) {
      return targetYear % 4 === 0 && (targetYear % 100 !== 0 || targetYear % 400 === 0) ? 29 : 28;
    }
    return [4, 6, 9, 11].includes(targetMonth) ? 30 : 31;
  };
  if (day < 1 || day > daysInMonth(year, month)) return null;

  const targetMonthIndex = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(targetMonthIndex / 12);
  const targetMonth = (targetMonthIndex % 12) + 1;
  if (targetYear < 1000 || targetYear > 9999) return null;

  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

export function renewIqamaExpiryDate(expiryDate: string): string | null {
  return addCalendarMonths(expiryDate, 3);
}
