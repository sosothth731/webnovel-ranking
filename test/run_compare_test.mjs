import { JSDOM } from "jsdom";
import { readFile } from "node:fs/promises";

// 네이버: A(순위 상승·증가 큼), B(순위 하락·증가 작음), C(이탈), D(신규)
// 카카오: K 하나. 리디(e북, 옛 이름 "리디북스"): 12-07에만 있음(수집 끊김 안내 확인용). 리디(웹소설): W 하나
const U = (n) => `https://example.com/${n}`;
const row = (d, p, rank, title, launch, type, val, url) =>
  `${d},${p},${rank},${title},작가${title},${launch},${type},"${val}",#로맨스,${url}`;
const MAIN_CSV = [
  "확인날짜,플랫폼,순위,작품명,작가명,론칭일,지표종류,지표값,키워드,URL",
  row("2026-12-07", "네이버시리즈", 5, "A", "2026-12-01", "다운로드수", "10만", U("a")),
  row("2026-12-10", "네이버시리즈", 4, "A", "2026-12-01", "다운로드수", "11만", U("a")),
  row("2026-12-14", "네이버시리즈", 2, "A", "2026-12-01", "다운로드수", "12.5만", U("a")),
  row("2026-12-07", "네이버시리즈", 1, "B", "2026-06-01", "다운로드수", "50만", U("b")),
  row("2026-12-14", "네이버시리즈", 3, "B", "2026-06-01", "다운로드수", "50.5만", U("b")),
  row("2026-12-07", "네이버시리즈", 9, "C", "2026-05-01", "다운로드수", "8만", U("c")),
  row("2026-12-14", "네이버시리즈", 8, "D", "2026-12-10", "다운로드수", "1만", U("d")),
  row("2026-12-07", "카카오페이지", 1, "K", "2026-01-01", "뷰수", "900,000", U("k")),
  row("2026-12-14", "카카오페이지", 1, "K", "2026-01-01", "뷰수", "1,000,000", U("k")),
  row("2026-12-07", "리디북스", 2, "R", "2026-02-01", "별점(리뷰수)", "4.5(100)", U("r")),            // 분리 이전 옛 이름 → e북으로 읽혀야 함
  row("2026-12-14", "리디북스(웹소설)", 1, "W", "2026-11-01", "별점(리뷰수)", "4.8(300)", U("w")),
  row("2026-12-07", "리디북스(웹소설)", 3, "W", "2026-11-01", "별점(리뷰수)", "4.8(200)", U("w")),
  "",
].join("\n");

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const dom = new JSDOM(html, {
  url: "http://localhost/",
  runScripts: "dangerously",
  resources: "usable",
  pretendToBeVisual: true,
  beforeParse(window) {
    window.Papa = {
      parse(text) {
        const lines = text.trim().split("\n");
        const headers = lines[0].split(",");
        const data = lines.slice(1).map((line) => {
          const cells = [];
          let cur = "";
          let inQ = false;
          for (const ch of line) {
            if (ch === '"') { inQ = !inQ; continue; }
            if (ch === "," && !inQ) { cells.push(cur); cur = ""; continue; }
            cur += ch;
          }
          cells.push(cur);
          const r = {};
          headers.forEach((h, i) => { r[h] = cells[i] ?? ""; });
          return r;
        });
        return { data };
      },
    };
    window.fetch = async (url) =>
      url.includes("webnovel_ranking.csv")
        ? { ok: true, text: async () => MAIN_CSV }
        : { ok: false, text: async () => "" };
  },
});
const { window } = dom;
await new Promise((r) => setTimeout(r, 300));
const wait = () => new Promise((r) => setTimeout(r, 50));

let failed = 0;
function assert(cond, msg) {
  console.log(`${cond ? "✅" : "❌"} ${msg}`);
  if (!cond) failed++;
}
const titles = () =>
  [...window.document.querySelectorAll("#compareWrap tbody .cmp-title")].map((a) => a.textContent);

// 1) 계산 (순수 함수)
const dates = ["2026-12-14", "2026-12-10", "2026-12-07"];
const rows = window.Papa.parse(MAIN_CSV).data;
const res = window.buildCompareRows(rows, dates, "네이버시리즈");
const by = Object.fromEntries(res.works.map((w) => [w.title, w]));
assert(res.baseline === "2026-12-07" && res.span === 7, "비교일은 7일 전(12-07), span 7");
assert(by.A.rank === 2 && by.A.rankDelta === 3, "A: 현재 2위, 5위→2위라 +3");
assert(by.A.bestRank === 2 && by.A.stayDays === 3, "A: 최고 2위, 체류 3일");
assert(by.A.growth === 25000 && Math.round(by.A.growthPct) === 25, "A: 10만→12.5만, +25,000 (+25%)");
assert(by.A.obsDays === 7 && Math.round(by.A.growthPerDay) === 3571, "A: 관측 7일, 하루 증가 3,571");
assert(by.A.ageDays === 13 && Math.round(by.A.perDay) === 9615, "A: 론칭 13일차, 하루 평균 9,615");
assert(by.B.rankDelta === -2 && by.B.growth === 5000, "B: 1위→3위라 -2, 증가 +5,000");
assert(by.C.rank === null && by.C.growth === null, "C: 최신일 TOP15 밖(이탈), 관측 하루뿐이라 증가량 없음");
assert(by.D.isNew === true && by.D.growth === null, "D: 신규, 증가량 없음");

// 2) 화면: 기본 정렬은 증가량 내림차순, 값 없는 작품은 맨 아래
window.location.hash = "#/compare";
await wait();
assert(window.document.getElementById("compareView").style.display === "block", "#/compare 이동 시 비교 화면이 보인다");
assert(window.document.getElementById("navCompare").classList.contains("active"), "navCompare가 active");
assert(!window.document.getElementById("navBoard").classList.contains("active"), "navBoard는 active가 아니다");
const first = titles();
assert(first[0] === "A" && first[1] === "B" && first.slice(2).sort().join() === "C,D", "기본 정렬(하루 증가순): A, B, 그 아래 값 없는 C·D");
const wrap = window.document.getElementById("compareWrap");
assert(wrap.innerHTML.includes("+25,000") && wrap.innerHTML.includes("+25.0%") && wrap.innerHTML.includes("+3,571"), "기간 증가·증가율·하루 증가가 표시된다");
assert(!wrap.innerHTML.includes("compare-warn"), "수집이 끊기지 않은 플랫폼에는 경고가 없다");
assert(wrap.innerHTML.includes("신규") && wrap.innerHTML.includes("이탈"), "신규/이탈이 표시된다");
assert(wrap.innerHTML.includes("±500"), "네이버시리즈는 반올림 오차 안내가 붙는다");
assert(wrap.querySelector('a.cmp-title[href*="#/work/"]') !== null, "작품 제목이 상세페이지 링크다");

// 3) 정렬 헤더: 현재 순위를 누르면 오름차순(1위부터)
wrap.querySelector('[data-sort="rank"]').click();
await wait();
const byRank = titles();
assert(byRank[0] === "A" && byRank[1] === "B" && byRank[2] === "D", "현재 순위순: A(2위), B(3위), D(8위), 이탈한 C는 맨 아래");
assert(byRank[3] === "C", "순위 정렬에서도 이탈 작품은 맨 아래");
wrap.querySelector('[data-sort="rank"]').click();
await wait();
assert(titles()[0] === "D", "같은 헤더를 다시 누르면 방향이 뒤집힌다(순위 큰 쪽이 위, C는 여전히 아래)");

// 4) 플랫폼 전환
wrap.querySelector('[data-platform="카카오페이지"]').click();
await wait();
assert(titles().join() === "K", "카카오페이지로 바꾸면 카카오 작품만 보인다");
assert(window.document.getElementById("compareWrap").innerHTML.includes("+100,000"), "카카오: 90만→100만, +100,000");
assert([...window.document.querySelectorAll("#compareWrap [data-platform]")].map((b) => b.dataset.platform).join() === "카카오페이지,리디북스(웹소설),리디북스(e북),네이버시리즈", "플랫폼 탭은 4개: 카카오·리디(웹소설)·리디(e북)·네이버");
window.document.querySelector('[data-platform="리디북스(웹소설)"]').click();
await wait();
assert(titles().join() === "W" && window.document.getElementById("compareWrap").innerHTML.includes("+100"), "리디(웹소설): 리뷰수 200→300, +100 (e북과 섞이지 않는다)");
window.document.querySelector('[data-platform="리디북스(e북)"]').click();
await wait();
const ridiHtml = window.document.getElementById("compareWrap").innerHTML;
assert(titles().join() === "R" && ridiHtml.includes("마지막 수집일은 2026-12-07"), "리디(e북): 옛 이름 '리디북스' 데이터가 e북으로 읽히고, 12-07에서 수집이 끊겼다는 안내와 함께 그 날짜 데이터를 보여 준다");
assert(ridiHtml.includes("<td class=\"num key\"><span class=\"muted\">2위") === false && ridiHtml.includes("2위"), "리디(e북): 기준일(12-07) 순위 2위가 '밖'이 아니라 현재 순위로 나온다");
window.eval("compareState.platform = '없는플랫폼'; renderCompare();");
assert(window.document.getElementById("compareWrap").innerHTML.includes("데이터가 아직 없어요"), "데이터 없는 플랫폼은 안내 문구가 나온다");

// 5) 회귀: 기본 보드로 돌아가면 보드가 보인다
window.location.hash = "";
await wait();
assert(window.document.getElementById("boardView").style.display === "block", "기본 라우트는 보드를 보여준다");
assert(window.document.getElementById("compareView").style.display === "none", "비교 화면은 숨겨진다");

console.log(failed ? `\n❌ ${failed}건 실패` : "\n✅ 비교 탭 테스트 전체 통과");
if (failed) process.exitCode = 1;
