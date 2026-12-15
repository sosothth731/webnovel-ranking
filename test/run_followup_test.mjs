import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { findFollowUps, daysBetween } from "../src/lib/followup.js";

let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✅" : "❌"} ${name}${ok ? "" : ` ${extra}`}`);
  if (!ok) failed++;
};

const dir = await mkdtemp(path.join(os.tmpdir(), "followup-"));
try {
  const csv = [
    "확인날짜,작품명,작가명,론칭일,별점,댓글수,다운로드수,키워드,URL",
    "2026-12-01,A,작가A,2026-12-01,9.0,1,1만,#로맨스,https://x/a",
    "2026-12-10,A,작가A,2026-12-01,9.1,2,5만,#로맨스,https://x/a", // 가장 최근 기록
    "2026-12-10,B,작가B,2026-12-08,9.0,1,2만,#로맨스,https://x/b",  // 오늘 목록에 있음 → 제외
    "2026-10-01,C,작가C,2026-10-01,9.0,1,3만,#로맨스,https://x/c",  // 론칭 74일 전 → 제외
    "2026-11-14,D,작가D,2026-11-14,9.0,1,4만,#로맨스,https://x/d",  // 론칭 30일 전 → 포함(D+30)
    "2026-11-13,E,작가E,2026-11-13,9.0,1,4만,#로맨스,https://x/e",  // 론칭 31일 전 → 제외
    "2026-12-13,F,작가F,,9.0,1,4만,#로맨스,https://x/f",            // 론칭일 없음 → 제외
    "",
  ].join("\r\n");
  const file = path.join(dir, "t.csv");
  await writeFile(file, "\ufeff" + csv, "utf8");

  const res = await findFollowUps(file, new Set(["https://x/b"]), 30, "2026-12-14");
  const urls = res.map((r) => r.url).sort();
  check("추적 대상: A(D+13)와 D(D+30)만", JSON.stringify(urls) === JSON.stringify(["https://x/a", "https://x/d"]), JSON.stringify(urls));
  const a = res.find((r) => r.url === "https://x/a");
  check("제목·작가·론칭일·경과일이 채워진다", a.title === "A" && a.author === "작가A" && a.launchDate === "2026-12-01" && a.ageDays === 13);
  check("D+30은 포함, D+31은 제외", res.some((r) => r.url === "https://x/d") && !res.some((r) => r.url === "https://x/e"));
  check("파일이 없으면 빈 배열", (await findFollowUps(path.join(dir, "none.csv"), new Set(), 30, "2026-12-14")).length === 0);
  check("daysBetween", daysBetween("2026-12-14", "2026-11-14") === 30);
} finally {
  await rm(dir, { recursive: true, force: true });
}
if (failed) { console.error(`\n❌ ${failed}건 실패`); process.exitCode = 1; } else console.log("\n✅ 후속 추적 테스트 전체 통과");
