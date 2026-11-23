// 时间戳格式：给人看的一律本地时间，给机器看的一律 ISO UTC。

export function formatStamp(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

export function formatIso(date) {
  return date.toISOString();
}
