import { readFile } from "node:fs/promises";
import { parseCsv } from "./csv.js";

/** YYYY-MM-DD 두 날짜의 일수 차이(a - b). */
export function daysBetween(a, b) {
  const toUtc = (s) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(a) - toUtc(b)) / 86400000);
}

/**
 * 누적 CSV에서 "론칭일이 최근 windowDays일 이내인데 오늘 수집 결과(todayUrls)에는 없는 작품"을 찾는다.
 *
 * 신작 수집은 "신규" 뱃지나 목록 앞쪽에 보이는 동안만 이루어져서, 뱃지가 사라지거나 목록에서
 * 밀려나면 그 작품은 더 이상 기록되지 않는다(실제로 매일10시무료 신작은 D+13 즈음 끊겼다).
 * 이 함수가 돌려주는 작품은 직접 상세페이지를 열어 D+30까지 이어서 기록한다.
 *
 * - 같은 작품이 여러 날 기록돼 있으면 가장 최근 기록 한 줄을 쓴다.
 * - 컬럼은 헤더 이름("확인날짜", "작품명", "작가명", "론칭일", "URL")으로 찾는다.
 * - 파일이 없거나 비어 있으면 빈 배열.
 */
export async function findFollowUps(csvPath, todayUrls, windowDays, todayStr) {
  let raw;
  try {
    raw = await readFile(csvPath, "utf8");
  } catch {
    return [];
  }
  const records = parseCsv(raw);
  if (records.length < 2) return [];

  const header = records[0];
  const col = (name) => header.indexOf(name);
  const [iDate, iTitle, iAuthor, iLaunch, iUrl] = ["확인날짜", "작품명", "작가명", "론칭일", "URL"].map(col);
  if (iDate < 0 || iLaunch < 0 || iUrl < 0) return [];

  const latest = new Map();
  for (const r of records.slice(1)) {
    const url = r[iUrl];
    if (!url || !r[iLaunch]) continue;
    const prev = latest.get(url);
    if (!prev || r[iDate] > prev[iDate]) latest.set(url, r);
  }

  const result = [];
  for (const [url, r] of latest) {
    if (todayUrls.has(url)) continue;
    const ageDays = daysBetween(todayStr, r[iLaunch]);
    if (ageDays < 0 || ageDays > windowDays) continue;
    result.push({
      url,
      title: iTitle >= 0 ? r[iTitle] : "",
      author: iAuthor >= 0 ? r[iAuthor] : "",
      launchDate: r[iLaunch],
      ageDays,
    });
  }
  return result;
}
