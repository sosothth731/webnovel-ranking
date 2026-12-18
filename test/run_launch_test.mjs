import { JSDOM } from "jsdom";
import { readFile } from "node:fs/promises";

// 오늘(마지막 수집일)은 2026-12-17(목). 이번 주=12/14~12/20, 전주=12/7~12/13, 전전주=11/30~12/6, 3주 전=11/23~11/29
const addDays = (d, n) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const lines = ["확인날짜,작품명,작가명,론칭일,별점,댓글수,다운로드수,키워드,URL"];
const addWork = (title, launch, values) => {
  for (const [n, v] of Object.entries(values)) lines.push(`${addDays(launch, Number(n))},${title},작가,${launch},9.0,1,"${v}",#로맨스,https://s/${title}`);
};
// 3주 전 (2작품, 표본 3개 미만)
addWork("X1", "2026-11-24", { 1: "8000", 3: "16000", 5: "24000", 7: "32000" });
addWork("X2", "2026-11-25", { 1: "8000", 3: "16000", 5: "24000", 7: "32000" });
// 전전주 (3작품): D+1 1.0만 / D+3 2.0만 / D+5 3.0만 / D+7 4.0만
["B1:2026-11-30", "B2:2026-12-01", "B3:2026-12-02"].forEach((s) => {
  const [t, l] = s.split(":"); addWork(t, l, { 1: "1.0만", 3: "2.0만", 5: "3.0만", 7: "4.0만" });
});
// 전주 (3작품): D+1 1.5만 / D+3 2.0만 / D+5 2.4만, D+7은 A1만(12/14)
addWork("A1", "2026-12-07", { 1: "1.5만", 3: "2.0만", 5: "2.4만", 7: "2.8만" });
addWork("A2", "2026-12-08", { 1: "1.5만", 3: "2.0만", 5: "2.4만" });
addWork("A3", "2026-12-09", { 1: "1.5만", 3: "2.0만", 5: "2.4만" });
// 이번 주 (2작품)
addWork("T1", "2026-12-14", { 1: "1.8만", 3: "4.0만" });   // D+3 = 12/17 (마지막 수집일)
addWork("T2", "2026-12-15", { 1: "2.4만" });
const SERIAL_CSV = lines.join("\n") + "\n";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const dom = new JSDOM(html, {
  url: "http://localhost/", runScripts: "dangerously", resources: "usable", pretendToBeVisual: true,
  beforeParse(window) {
    window.Papa = { parse(text) {
      const ls = text.trim().split("\n"); const hs = ls[0].split(",");
      return { data: ls.slice(1).map((line) => {
        const cells = []; let cur = "", q = false;
        for (const ch of line) { if (ch === '"') { q = !q; continue; } if (ch === "," && !q) { cells.push(cur); cur = ""; continue; } cur += ch; }
        cells.push(cur); const r = {}; hs.forEach((h, i) => { r[h] = cells[i] ?? ""; }); return r; }) };
    } };
    window.fetch = async (url) => url.includes("naver_dailyfree_romance_new.csv")
      ? { ok: true, text: async () => SERIAL_CSV } : { ok: false, text: async () => "" };
  },
});
const { window } = dom;
await new Promise((r) => setTimeout(r, 300));
const wait = () => new Promise((r) => setTimeout(r, 50));
let failed = 0;
const assert = (c, m) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) failed++; };
const $ = (s) => window.document.querySelector(s);
const norm = (el) => (el ? el.textContent.replace(/\s+/g, " ") : "");
const cohortRow = (label) => [...window.document.querySelectorAll("#launchWrap table")[0].querySelectorAll("tbody tr")].find((tr) => tr.querySelector("th b")?.textContent === label);
const workRow = (title) => [...window.document.querySelectorAll("#launchWrap table")[1].querySelectorAll("tbody tr:not(.lgroup)")].find((tr) => tr.querySelector("th a")?.textContent === title);

assert(window.parseCount("5.2만") === 52000 && window.parseCount("2.3천") === 2300 && window.parseCount("1,234") === 1234 && window.parseCount("") === null, "parseCount: 만/천/쉼표/빈 값");
assert(window.weekStartOf("2026-12-17") === "2026-12-14" && window.weekStartOf("2026-12-14") === "2026-12-14" && window.weekStartOf("2026-12-13") === "2026-12-07", "주는 월요일 시작(일요일은 앞 주)");

window.location.hash = "#/launch";
await wait();
assert($("#launchView").style.display === "block" && $("#navLaunch").classList.contains("active"), "#/launch: 화면이 보이고 탭이 active");

// ── 론칭 요일 필터: 기본은 월·토. 테스트 데이터는 월~수에 걸쳐 있다
const chips = () => [...window.document.querySelectorAll("#launchWrap [data-day]")];
const chipText = () => chips().map((b) => b.textContent.trim()).join("|");
assert(chipText() === "월 3|화 4|수 3|목 0|금 0|토 0|일 0", `요일 칩과 요일별 론칭 작품 수(필터 적용 전): ${chipText()}`);
assert(chips().filter((b) => b.classList.contains("active")).map((b) => b.dataset.day).join() === "1,6", "기본 선택은 월(1)·토(6)");
const mondayOnly = [...window.document.querySelectorAll("#launchWrap table")[1].querySelectorAll("tbody tr:not(.lgroup) th a")].map((a) => a.textContent).sort().join();
assert(mondayOnly === "A1,B1,T1", `월·토 기본 필터: 월요일 론칭 A1,B1,T1만 보인다 (${mondayOnly})`);
assert(norm($("#launchWrap")).includes("작품 1개") && !norm($("#launchWrap")).includes("A2"), "화요일 작품(A2 등)은 빠진다");
$('[data-day="1"]').click(); await wait();
$('[data-day="6"]').click(); await wait();
assert(norm($("#launchWrap")).includes("선택한 론칭 요일에 오픈한 작품이 없어요"), "월·토를 모두 끄면 안내 문구(칩은 그대로 남는다)");
assert(chips().length === 7, "빈 결과에도 요일 칩은 남아 있다");
$('[data-day="1"]').click(); await wait();
// 이후 케이스는 모든 요일을 켠 상태에서 확인 (월은 방금 켰고, 토는 꺼진 상태)
for (const d of [2, 3, 4, 5, 6, 0]) { $(`[data-day="${d}"]`).click(); await wait(); }
assert(chips().every((b) => b.classList.contains("active")), "요일을 모두 켤 수 있다");

// ── 주차별 비교 표
const names = [...window.document.querySelectorAll("#launchWrap table")[0].querySelectorAll("tbody th b")].map((b) => b.textContent);
assert(JSON.stringify(names) === JSON.stringify(["이번 주", "전주", "전전주", "3주 전"]), `주차 행: 이번 주/전주/전전주/3주 전 (${names})`);
const thisWeek = norm(cohortRow("이번 주"));
assert(thisWeek.includes("12/14~12/20 오픈 · 작품 2개"), "이번 주 행: 기간과 작품 수");
assert(thisWeek.includes("2.1만") && thisWeek.includes("−1주 ▲ 1.4배") && thisWeek.includes("−2주 ▲ 2.1배"), "이번 주 D+1: 중앙값 2.1만, 전주 대비 ▲1.4배·전전주 대비 ▲2.1배를 한 칸에 같이 표시");
assert(thisWeek.includes("4.0만") && thisWeek.includes("−1주 ▲ 2.0배") && thisWeek.includes("1/2개 집계"), "이번 주 D+3: 2작품 중 1개만 도래 → 4.0만, '1/2개 집계'");
assert(thisWeek.includes("집계 전"), "이번 주 D+7/D+30은 '집계 전'");
const lastWeek = norm(cohortRow("전주"));
assert(lastWeek.includes("2.8만") && lastWeek.includes("1/3개 집계") && lastWeek.includes("−1주 ▼ 0.7배"), "전주 D+7: 3개 중 1개만 → 2.8만, 전전주 대비 ▼0.7배");
assert(!norm(cohortRow("전주")).includes("−2주"), "전주 행에는 −2주(3주 전 대비) 줄이 없다(그 주 작품 2개 < 3개)");
assert(norm($("#launchWrap table tfoot")).includes("표본 부족 0/5"), "지난 작품 전체의 D+30은 '표본 부족 0/5'");

// ── 오픈 주별 작품 표
const groups = [...window.document.querySelectorAll("#launchWrap tr.lgroup")].map((tr) => norm(tr));
assert(groups.length === 3 && groups[0].includes("이번 주 · 12/14~12/20 · 작품 2개") && groups[1].includes("전주 · 12/7~12/13 · 작품 3개") && groups[2].includes("전전주 · 11/30~12/6 · 작품 3개"), "최근 3주만 묶음으로 펼쳐지고 주 이름·기간·작품 수가 표시");
assert(workRow("X1") === undefined, "3주 전 작품(X1)은 처음엔 접혀 있다");
assert(norm(workRow("T1")).includes("▲ 1.2배"), "기본 기준=전주: T1 D+1 1.8만 ÷ 전주 중앙값 1.5만 = ▲1.2배");
assert(norm(workRow("T2")).includes("▲ 1.6배"), "T2 D+1 2.4만 ÷ 1.5만 = ▲1.6배");
assert(norm(workRow("A1")).includes("▲ 1.5배"), "A1은 자기 주의 전주(전전주) 중앙값 1.0만 대비 ▲1.5배");
assert(norm(workRow("B1")).includes("표본 부족"), "B1의 전주(3주 전)는 2작품뿐이라 '표본 부족'");
assert(norm(workRow("T2")).includes("12/18 집계"), "T2의 D+3은 '12/18 집계' 예정일");

// ── 차트
const chart = norm($(".launch-chart"));
assert(chart.includes("T1의 오픈 후 추이") && chart.includes("D+1에는 전주 중앙값의 1.2배, D+3에는 2.0배예요"), "기본 선택은 체크포인트가 2개 이상인 T1, 전주 기준 설명");
assert($(".launch-chart svg").innerHTML.includes("전주 중앙값") && $(".launch-chart svg polyline") !== null, "차트에 기준 라벨과 선이 그려진다");

// ── 비교 기준 전환: 전전주
$('[data-base="prev2"]').click(); await wait();
assert(norm(workRow("T1")).includes("▲ 1.8배"), "기준=전전주: T1 D+1 1.8만 ÷ 1.0만 = ▲1.8배");
assert(norm($(".launch-chart")).includes("전전주 중앙값의 1.8배"), "차트 설명도 전전주 기준으로 바뀐다");
$('[data-base="all"]').click(); await wait();
assert(norm($("#launchWrap")).includes("자기 자신을 뺀 지난 작품 전체의 중앙값 대비"), "기준=전체: 안내 문구 변경");
// T1을 뺀 D+1 값: 0.8만×2, 1.0만×3, 1.5만×3, 2.4만(T2) → 9개, 중앙값(5번째) 1.0만 → 1.8 ÷ 1.0
assert(norm(workRow("T1")).includes("▲ 1.8배"), "기준=전체: T1 D+1 1.8만 ÷ (T1을 뺀 전체 중앙값 1.0만) = ▲1.8배");
$('[data-base="prev"]').click(); await wait();

// ── 이전 주 더 보기
const more = $("[data-more]");
assert(more && more.textContent.includes("이전 1주 더 보기"), "'이전 1주 더 보기' 버튼");
more.click(); await wait();
assert(workRow("X1") !== undefined && norm($("#launchWrap")).includes("3주 전 · 11/23~11/29 · 작품 2개"), "펼치면 3주 전 묶음과 X1이 보인다");

// ── 다른 작품 추이 보기
$('[data-pick="https://s/A1"]').click(); await wait();
assert(norm($(".launch-chart")).includes("A1의 오픈 후 추이"), "'추이 보기'로 차트 작품 변경");
assert(workRow("T1").querySelector("th a").getAttribute("href").startsWith("#/romance/work/"), "연재 작품 제목은 기존 상세로 연결");

// ── 단행본 탭(데이터 없음), 회귀
$('[data-kind="volume"]').click(); await wait();
assert(norm($("#launchWrap")).includes("수집을 시작한 날부터 쌓여요"), "단행본은 데이터가 없으면 안내 문구");
window.location.hash = ""; await wait();
assert($("#boardView").style.display === "block" && $("#launchView").style.display === "none", "기본 라우트는 보드, 신작 추이는 숨김");

console.log(failed ? `\n❌ ${failed}건 실패` : "\n✅ 신작 추이(주차별) 테스트 전체 통과");
if (failed) process.exitCode = 1;
