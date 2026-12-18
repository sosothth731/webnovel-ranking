import { JSDOM } from "jsdom";
import { readFile } from "node:fs/promises";

// 마지막 수집일은 2026-12-14(월). 론칭 요일: M1=월(12/7), S1=토(12/12), T1=화(12/8), M0=월(11/30)
const lines = ["확인날짜,작품명,작가명,론칭일,별점,댓글수,다운로드수,키워드,URL"];
const add = (date, title, launch, value) => lines.push(`${date},${title},작가${title},${launch},9.0,1,"${value}",#로맨스,https://s/${title}`);
// M1: 1·2·3·5·7일차 모두 있음
[["12-08", "1.5만"], ["12-09", "2.0만"], ["12-10", "2.4만"], ["12-12", "3.0만"], ["12-14", "3.5만"]].forEach(([d, v]) => add(`2026-${d}`, "M1", "2026-12-07", v));
// S1: 1·2일차까지만 (3일차는 12/15라 아직 안 옴)
add("2026-12-13", "S1", "2026-12-12", "9천");
add("2026-12-14", "S1", "2026-12-12", "1.2만");
// T1(화): 기본 필터에서는 안 보여야 한다
add("2026-12-09", "T1", "2026-12-08", "7천");
// M0: 3일차(12/3) 값이 비어 있음 → 앞날(12/2) 값으로 대신. 5·7일차는 없는데 그 뒤(12/9)에는 기록이 있음 → 누락
add("2026-12-01", "M0", "2026-11-30", "1.0만");
add("2026-12-02", "M0", "2026-11-30", "1.4만");
add("2026-12-03", "M0", "2026-11-30", "");
add("2026-12-09", "M0", "2026-11-30", "3.0만");
// M00(월, 11/2 론칭): 13일차까지만 기록되고 끊김 → 30일차(12/2)는 '미수집'
[["11-03", "5천"], ["11-04", "8천"], ["11-05", "9천"], ["11-07", "1.0만"], ["11-09", "1.1만"], ["11-15", "1.3만"]].forEach(([d, v]) => add(`2026-${d}`, "M00", "2026-11-02", v));
const SERIAL_CSV = lines.join("\n") + "\n";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
let copied = null;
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
    Object.defineProperty(window.navigator, "clipboard", { value: { writeText: async (t) => { copied = t; } }, configurable: true });
  },
});
const { window } = dom;
await new Promise((r) => setTimeout(r, 300));
const wait = () => new Promise((r) => setTimeout(r, 50));
let failed = 0;
const assert = (c, m) => { console.log(`${c ? "✅" : "❌"} ${m}`); if (!c) failed++; };
const $ = (s) => window.document.querySelector(s);
const norm = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
const titles = () => [...window.document.querySelectorAll("#launchWrap tbody th a")].map((a) => a.textContent);
const rowOf = (title) => [...window.document.querySelectorAll("#launchWrap tbody tr")].find((t) => t.querySelector("th a")?.textContent === title);
const cells = (title) => { const tr = rowOf(title); return tr ? [...tr.querySelectorAll("td.lv")].map((td) => td.textContent.trim()) : null; };

window.location.hash = "#/launch";
await wait();
assert($("#launchView").style.display === "block" && $("#navLaunch").classList.contains("active"), "#/launch: 화면이 보이고 탭이 active");
assert($("#navLaunch").textContent.trim() === "신작 뷰수", "탭 이름은 '신작 뷰수'");
assert([...window.document.querySelectorAll("#launchWrap thead th")].map((t) => t.textContent.trim()).join("|") === "작품|필명|론칭 일자|1일차|2일차|3일차|5일차|7일차|30일차(한 달)", "열은 작품·필명·론칭 일자·1/2/3/5/7/30일차뿐");

// 기본: 월·토만
assert(titles().join() === "S1,M1,M0,M00", `기본 월·토 필터 + 최신 오픈순: S1(토), M1, M0, M00(월) (${titles()})`);
assert(!titles().includes("T1"), "화요일 론칭 T1은 기본에서 빠진다");
assert([...window.document.querySelectorAll("#launchWrap [data-day]")].map((b) => b.textContent.trim()).join("|") === "월 3|화 1|수 0|목 0|금 0|토 1|일 0", "요일 칩에 요일별 전체 작품 수");

// 값
assert(JSON.stringify(cells("M1")) === JSON.stringify(["1.5만", "2.0만", "2.4만", "3.0만", "3.5만", "—"]), `M1: 1·2·3·5·7일차 값, 30일차는 아직 — (${cells("M1")})`);
assert(JSON.stringify(cells("S1")) === JSON.stringify(["9천", "1.2만", "—", "—", "—", "—"]), `S1: 3일차부터는 아직 안 왔으므로 — (${cells("S1")})`);
const m0 = cells("M0");
assert(m0[0] === "1.0만" && m0[1] === "1.4만", "M0: 1·2일차 값");
assert(m0[2] === "1.4만" && rowOf("M0").querySelector("td.approx") !== null, "M0 3일차: 그 날 값이 비어 앞날(1.4만)로 대신하고 기울임(approx) 표시");
assert(m0[3] === "누락" && m0[4] === "누락", "M0 5·7일차: 그 뒤(12/9)에도 기록이 이어졌는데 그날만 없으면 '누락'");
assert(m0[5] === "—", "M0 30일차(12/30)는 아직 오지 않아 —");
assert(JSON.stringify(cells("M00")) === JSON.stringify(["5천", "8천", "9천", "1.0만", "1.1만", "미수집"]), `M00: 13일차에서 기록이 끊겼으므로 30일차는 '미수집'이고 '누락'과 구분된다 (${cells("M00")})`);
const pen = [...rowOf("S1").children].map((c) => c.textContent.trim());
assert(pen[1] === "작가S1" && !rowOf("S1").querySelector("th").textContent.includes("작가S1"), "필명은 별도 열에 있고 작품 칸에는 섞이지 않는다");
assert(norm($("#launchWrap tbody tr")).includes("2026.12.12 (토)"), "오픈일은 날짜와 요일로 표시");

// 요일 칩
$('[data-day="2"]').click(); await wait();
assert(titles().includes("T1"), "화요일을 켜면 T1이 나온다");
$('[data-day="2"]').click(); await wait();

// 정렬
$("[data-order]").click(); await wait();
assert(titles().join() === "M00,M0,M1,S1", "오래된 순으로 바꾸면 M00, M0, M1, S1");
$("[data-order]").click(); await wait();

// 복사
$("[data-copy]").click(); await wait();
const tsv = (copied || "").split("\n");
assert(tsv[0] === "작품명\t필명\t론칭 일자\t1일차\t2일차\t3일차\t5일차\t7일차\t30일차", "복사 내용의 첫 줄은 머리글(탭 구분, 필명·론칭 일자·30일차 포함)");
assert(tsv[1] === "S1\t작가S1\t2026-12-12\t9천\t1.2만\t\t\t\t", `복사 내용: 아직 안 온 칸은 빈 칸 (${JSON.stringify(tsv[1])})`);
assert(tsv.some((l) => l === "M1\t작가M1\t2026-12-07\t1.5만\t2.0만\t2.4만\t3.0만\t3.5만\t"), "복사 내용: M1 한 줄");
assert(norm($(".launch-msg")).includes("복사했어요 (4행)"), "복사 후 안내 문구");
assert(tsv.some((l) => l === "M00\t작가M00\t2026-11-02\t5천\t8천\t9천\t1.0만\t1.1만\t"), "복사 내용: 미수집 칸도 빈 칸(글자 '미수집'이 시트에 들어가지 않는다)");

// 월·토를 모두 끄면
$('[data-day="1"]').click(); await wait();
$('[data-day="6"]').click(); await wait();
assert(norm($("#launchWrap")).includes("선택한 론칭 요일에 오픈한 작품이 없어요") && window.document.querySelectorAll("#launchWrap [data-day]").length === 7, "요일을 모두 끄면 안내 문구, 칩은 남는다");

// 단행본 탭(데이터 없음), 회귀
$('[data-kind="volume"]').click(); await wait();
assert(norm($("#launchWrap")).includes("수집을 시작한 날부터 쌓여요"), "단행본은 데이터가 없으면 안내 문구");
window.location.hash = ""; await wait();
assert($("#boardView").style.display === "block" && $("#launchView").style.display === "none", "기본 라우트는 보드, 신작 뷰수는 숨김");

console.log(failed ? `\n❌ ${failed}건 실패` : "\n✅ 신작 뷰수 테스트 전체 통과");
if (failed) process.exitCode = 1;
