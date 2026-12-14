import * as cheerio from "cheerio";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  parseVolumeDetail,
  parseListPage,
  isWithinDays,
} from "../src/scrapers/naverseries-volume-romance.js";
import { appendVolumeRowsToCsv, writeVolumeDailySnapshotCsv, parseCsv } from "../src/lib/csv.js";

let failed = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "✅" : "❌"} ${name}${ok ? "" : ` — 기대 ${JSON.stringify(expected)}, 실제 ${JSON.stringify(actual)}`}`);
  if (!ok) failed++;
}

// 1) 실제 단행본 상세페이지 소스에서 발췌한 샘플
const html = await readFile(new URL("./sample_volume_detail.html", import.meta.url), "utf8");
const d = parseVolumeDetail(html);
console.log("\n=== 단행본 상세페이지 파싱 결과 ===");
console.log(d);

check("제목", d.title, "소꿉친구와 임신계약 [삽화본][단행본]");
check("작가", d.author, "리나리아L");
check("출판사", d.publisher, "어셈블");
check("별점", d.rating, "9.7");
check("다운로드수", d.downloadCount, "5.2만");
check("댓글수", d.commentCount, "112");
check("총 권수", d.volumeCount, "4");
check("로맨스 판정", d.isRomance, true);
check("장르코드", d.genreCode, "201");
check("19금", d.adult, true);
check("연재본 연결", d.serialLinked, true);
check(
  "키워드(#NOVEL 제외, 줄거리 속 해시태그 제외)",
  d.keywords,
  "#로맨스 #소꿉친구 #순정남 #친구에서연인 #첫사랑 #로맨틱코미디"
);
check(
  "회차 목록 주소",
  d.volumeListPath,
  "/novel/volumeList.series?productNo=14591046&sortOrder=DESC&totalCount=4"
);

// 2) 상세 영역이 없는 페이지(로그인/차단 안내 등)는 null
check("상세 영역 없음 → null", parseVolumeDetail("<html><body>로그인이 필요합니다</body></html>"), null);

// 3) 신작 판정(날짜 창)
check("0일 전 포함", isWithinDays("2026-12-14", 30, "2026-12-14"), true);
check("30일 전 포함", isWithinDays("2026-11-14", 30, "2026-12-14"), true);
check("31일 전 제외", isWithinDays("2026-11-13", 30, "2026-12-14"), false);
check("미래 날짜 제외", isWithinDays("2026-12-20", 30, "2026-12-14"), false);

// 4) 목록 파서: 단행본 목록 실물 샘플은 아직 없어서, 같은 구조를 쓰는 기존 목록 샘플로 선택자만 확인한다
const listHtml = await readFile(new URL("./sample_list.html", import.meta.url), "utf8");
const items = parseListPage(cheerio.load(listHtml));
console.log(`\n=== 목록 파서(기존 매일10시무료 샘플 기준) ${items.length}건 ===`);
check("목록에서 작품 추출", items.length > 0 && items.every((i) => /^\d+$/.test(i.productNo) && i.title), true);
check("작품번호 중복 없음", new Set(items.map((i) => i.productNo)).size, items.length);
check(
  "구조를 못 찾으면 본문 링크로 보조 탐색",
  parseListPage(
    cheerio.load(
      '<div id="content"><a href="/novel/detail.series?productNo=111" title="가"></a><a href="/novel/detail.series?productNo=111"></a></div>'
    )
  ),
  [{ productNo: "111", title: "가", author: "" }]
);

// 5) CSV 저장: 컬럼 순서, 같은 날 재실행 시 교체, 쉼표/따옴표 이스케이프
const dir = await mkdtemp(path.join(os.tmpdir(), "volume-csv-"));
try {
  const rows = [
    {
      title: '제목, "쉼표"와 따옴표',
      author: "작가",
      publisher: "출판사",
      launchDate: "2026-12-01",
      volumeCount: "2",
      rating: "9.5",
      commentCount: "10",
      downloadCount: "1.2만",
      adult: "Y",
      serialLinked: "N",
      keywords: "#로맨스 #현대로맨스",
      url: "https://series.naver.com/novel/detail.series?productNo=1",
    },
  ];
  await appendVolumeRowsToCsv(rows, dir);
  const { filePath } = await appendVolumeRowsToCsv([...rows, { ...rows[0], title: "두 번째" }], dir);
  const parsed = parseCsv(await readFile(filePath, "utf8"));
  check(
    "헤더",
    parsed[0],
    ["확인날짜", "작품명", "작가명", "출판사", "론칭일", "총권수", "별점", "댓글수", "다운로드수", "19금", "연재본연결", "키워드", "URL"]
  );
  check("같은 날 재실행 시 교체(2건만 남음)", parsed.length - 1, 2);
  check("쉼표·따옴표 복원", parsed[1][1], '제목, "쉼표"와 따옴표');
  check("다운로드수 컬럼 위치", parsed[1][8], "1.2만");
  const daily = await writeVolumeDailySnapshotCsv(rows, dir);
  check("일별 스냅샷 경로", daily.includes(path.join("daily_volume", "")), true);
} finally {
  await rm(dir, { recursive: true, force: true });
}

if (failed) {
  console.error(`\n❌ ${failed}건 실패`);
  process.exitCode = 1;
} else {
  console.log("\n✅ 단행본 수집기 테스트 전체 통과");
}
