const formatBangladeshDateKey = (date: Date): string => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
};

export const isBeforeBangladeshToday = (date: Date, now = new Date()): boolean =>
  formatBangladeshDateKey(date) < formatBangladeshDateKey(now);
