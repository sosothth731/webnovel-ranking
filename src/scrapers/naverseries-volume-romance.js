import * as cheerio from "cheerio";
import { fetchHtml, sleep, extractHashtags, extractEarliestDate } from "../lib/http.js";
import { findFollowUps } from "../lib/followup.js";

// 네이버시리즈 웹소설 메뉴의 "인기 단행본" 목록 주소(상세페이지 LNB에서 확인됨).
// orderTypeCode=NEW(최신순)는 "매일10시무료" 목록에서 쓰던 값을 그대로 붙인 것이라,
// 이 목록에서도 최신순으로 동작하는지는 아직 실측하지 못했다.
// 실행 로그의 "론칭일 범위"를 보고 확인하고, 필요하면 VOLUME_LIST_URL 환경변수로 바꾼다.
const LIST_URL_BASE =
  process.env.VOLUME_LIST_URL ||
  "https://series.naver.com/novel/specialFreeList.series?specialFreeTypeCode=SEPARATED_VOLUME_CONTENTS&orderTypeCode=NEW";
const REQUEST_DELAY_MS = Number(process.env.REQUEST_DELAY_MS || 500);

// "신작" = 1권 론칭일이 오늘 기준 N일 이내인 단행본. 마지막 체크포인트가 30일차라서 30일이다.
const NEW_WINDOW_DAYS = Number(process.env.VOLUME_NEW_WINDOW_DAYS || 30);
// 목록은 앞쪽부터 이 쪽수/작품 수까지만 훑는다 (작품마다 상세페이지를 추가 조회하므로 상한이 필요).
const MAX_LIST_PAGES = Number(process.env.VOLUME_MAX_LIST_PAGES || 6);
const MAX_ITEMS = Number(process.env.VOLUME_MAX_ITEMS || 100);
const OUTPUT_CSV = "output/naver_volume_romance_new.csv";

/**
 * 네이버시리즈 "단행본" 로맨스 신작의 다운로드수·댓글수·별점을 수집한다.
 *
 * 1) 단행본 목록을 앞쪽부터 훑어 작품 후보를 모은다.
 * 2) 작품마다 상세페이지를 열어 로맨스 장르만 남긴다.
 * 3) 로맨스 작품은 회차 목록에서 1권 론칭일을 구해 최근 N일 이내인 것만 남긴다.
 */
export async function collectNaverVolumeRomanceNew() {
  const firstHtml = await fetchHtml(pageUrl(1));
  const items = parseListPage(cheerio.load(firstHtml));
  if (!items.length) {
    throw new Error(
      "네이버시리즈(단행본): 목록에서 작품을 하나도 찾지 못했습니다. 목록 주소나 페이지 구조를 확인해주세요 " +
        `(${pageUrl(1)})`
    );
  }

  const seen = new Set(items.map((i) => i.productNo));
  for (let page = 2; page <= MAX_LIST_PAGES && items.length < MAX_ITEMS; page++) {
    let html;
    try {
      html = await fetchHtml(pageUrl(page));
    } catch (err) {
      console.warn(`[네이버시리즈-단행본] ${page}페이지 조회 실패: ${err.message}`);
      break;
    }
    // 같은 목록이 반복되거나 끝에 도달하면 새 작품이 없으므로 멈춘다.
    const fresh = parseListPage(cheerio.load(html)).filter((i) => !seen.has(i.productNo));
    if (!fresh.length) break;
    fresh.forEach((i) => seen.add(i.productNo));
    items.push(...fresh);
    await sleep(REQUEST_DELAY_MS);
  }

  const candidates = items.slice(0, MAX_ITEMS);
  const today = todayKoreaDate();
  const stats = { scanned: candidates.length, parseFailed: 0, romance: 0, noDate: 0 };
  const launchDates = [];
  const rows = [];

  for (const item of candidates) {
    const url = detailUrl(item.productNo);
    let detail = null;
    try {
      detail = parseVolumeDetail(await fetchHtml(url));
    } catch (err) {
      console.warn(`[네이버시리즈-단행본] ${item.title} 상세정보 조회 실패: ${err.message}`);
    }
    await sleep(REQUEST_DELAY_MS);

    if (!detail) {
      stats.parseFailed++;
      continue;
    }
    if (!detail.isRomance) continue;
    stats.romance++;

    const launchDate = await fetchLaunchDate(detail.volumeListPath, url);
    await sleep(REQUEST_DELAY_MS);
    if (!launchDate) {
      stats.noDate++;
      continue;
    }
    launchDates.push(launchDate);
    if (!isWithinDays(launchDate, NEW_WINDOW_DAYS, today)) continue;

    rows.push(buildRow(item, detail, launchDate, url));
  }

  // 목록 앞쪽에서 밀려난 작품도 론칭 후 NEW_WINDOW_DAYS일(30일차 값을 채울 때까지)은 직접 열어서 계속 기록한다.
  const followUps = await findFollowUps(
    OUTPUT_CSV,
    new Set(rows.map((r) => r.url)),
    NEW_WINDOW_DAYS,
    today
  );
  let followed = 0;
  for (const fu of followUps) {
    try {
      const detail = parseVolumeDetail(await fetchHtml(fu.url));
      if (detail) {
        rows.push(buildRow({ title: fu.title, author: fu.author }, detail, fu.launchDate, fu.url));
        followed++;
      }
    } catch (err) {
      console.warn(`[네이버시리즈-단행본] 후속 추적 실패 ${fu.title}: ${err.message}`);
    }
    await sleep(REQUEST_DELAY_MS);
  }

  launchDates.sort();
  const range = launchDates.length
    ? `${launchDates[0]} ~ ${launchDates[launchDates.length - 1]}`
    : "확인된 값 없음";
  process.stdout.write(
    `[네이버시리즈-단행본] 목록 ${stats.scanned}건 확인 / 로맨스 ${stats.romance}건 / ` +
      `론칭일 범위 ${range} / 최근 ${NEW_WINDOW_DAYS}일 이내 ${rows.length}건 / ` +
      `상세 파싱 실패 ${stats.parseFailed}건 / 론칭일 확인 실패 ${stats.noDate}건 / ` +
      `후속 추적 ${followed}건(대상 ${followUps.length}건)\n`
  );

  // 전부 파싱에 실패했다면 "신작이 없는 날"이 아니라 접근 차단·로그인 요구·구조 변경일 가능성이 크다.
  if (stats.scanned > 0 && stats.parseFailed === stats.scanned) {
    throw new Error(
      "네이버시리즈(단행본): 상세페이지를 하나도 읽지 못했습니다 (.end_head 없음). " +
        "성인 인증/로그인 요구, 접근 차단 또는 페이지 구조 변경일 수 있습니다."
    );
  }

  return rows;
}

function buildRow(item, detail, launchDate, url) {
  return {
    title: item.title || detail.title,
    author: item.author || detail.author,
    publisher: detail.publisher,
    launchDate,
    volumeCount: detail.volumeCount,
    rating: detail.rating,
    commentCount: detail.commentCount,
    downloadCount: detail.downloadCount,
    adult: detail.adult ? "Y" : "N",
    serialLinked: detail.serialLinked ? "Y" : "N",
    keywords: detail.keywords,
    url,
  };
}

function pageUrl(page) {
  return `${LIST_URL_BASE}${LIST_URL_BASE.includes("?") ? "&" : "?"}page=${page}`;
}

function detailUrl(productNo) {
  return `https://series.naver.com/novel/detail.series?productNo=${productNo}`;
}

/**
 * 목록 페이지 하나를 파싱한다. "매일10시무료" 목록(.lst_list > li)과 같은 구조를 먼저 시도하고,
 * 못 찾으면 본문 안의 상세페이지 링크를 모아 보조로 쓴다.
 */
export function parseListPage($) {
  const items = [];
  const seen = new Set();
  const add = (href, title, author) => {
    const match = (href || "").match(/productNo=(\d+)/);
    if (!match || seen.has(match[1])) return;
    seen.add(match[1]);
    items.push({ productNo: match[1], title: (title || "").trim(), author: (author || "").trim() });
  };

  $(".lst_list > li").each((_, li) => {
    const $li = $(li);
    const $link = $li.find('h3 a[href*="detail.series?productNo="]').first();
    if (!$link.length) return;
    add(
      $link.attr("href"),
      $link.attr("title") || $link.text(),
      $li.find(".cont .author").first().text()
    );
  });

  if (!items.length) {
    $('#content a[href*="detail.series?productNo="]').each((_, a) => {
      add($(a).attr("href"), $(a).attr("title") || "", "");
    });
  }
  return items;
}

/**
 * 단행본 상세페이지 하나를 파싱한다 (실제 상세페이지 소스로 확인한 구조).
 * - 별점: .end_head .score_area em
 * - 다운로드수: .end_head .btn_download span (예: "5.2만")
 * - 댓글수: .end_head #commentCount
 * - 키워드/장르: meta description의 "줄거리:" 앞쪽 #해시태그, 그리고 .end_info의 장르 링크(genreCode=201 = 로맨스)
 * - 작가/출판사: .end_info 안의 "글", "출판사" 라벨 옆 링크
 * - 총 권수: .end_total_episode strong
 * - 회차 목록 주소: 스크립트의 sVolumeListUrl
 * 상세 영역(.end_head)을 찾지 못하면 null을 반환한다 (성인 인증 페이지·차단 페이지 등).
 */
export function parseVolumeDetail(html) {
  const $ = cheerio.load(html);
  const $head = $(".end_head").first();
  if (!$head.length) return null;

  const title =
    ($('meta[property="og:title"]').attr("content") || "").trim() ||
    $head.find("h2").first().clone().children().remove().end().text().trim();

  // "줄거리:" 뒤의 본문에 #이 섞여 있어도 키워드로 오인하지 않도록 앞부분만 쓴다. 의미 없는 #NOVEL은 뺀다.
  const description = $('meta[name="description"]').attr("content") || "";
  const keywords = extractHashtags(description.split("줄거리:")[0])
    .split(" ")
    .filter((k) => k && k !== "#NOVEL")
    .join(" ");

  const genreHref = $('.end_info a[href*="genreCode="]').first().attr("href") || "";
  const genreCode = (genreHref.match(/genreCode=(\d+)/) || [])[1] || "";
  const isRomance = keywords.split(" ").includes("#로맨스") || genreCode === "201";

  const labeled = (label) => {
    const values = [];
    $(".end_info .info_lst li").each((_, li) => {
      const $li = $(li);
      if ($li.children("span").first().text().trim() !== label) return;
      $li.find("a").each((__, a) => values.push($(a).text().trim()));
    });
    return values.filter(Boolean).join(", ");
  };

  const infoText = $(".end_info").text();
  const adult =
    $head.find("h2 .ico_age2").first().text().trim() === "19" || infoText.includes("청소년 이용불가");

  const volumeListMatch = html.match(/sVolumeListUrl\s*:\s*'([^']+)'/);

  return {
    title,
    author: labeled("글"),
    publisher: labeled("출판사"),
    rating: $head.find(".score_area em").first().text().trim(),
    downloadCount: $head.find(".btn_download span").first().text().trim(),
    commentCount: $head.find("#commentCount").first().text().trim(),
    volumeCount: $(".end_total_episode strong").first().text().trim(),
    keywords,
    genreCode,
    isRomance,
    adult,
    serialLinked: $head.find(".user_action_area a.btn_white").text().includes("연재본"),
    volumeListPath: volumeListMatch ? volumeListMatch[1] : "",
  };
}

/** 회차 목록을 오름차순으로 불러 가장 이른 날짜(= 1권 론칭일)를 구한다. 실패하면 빈 문자열. */
async function fetchLaunchDate(volumeListPath, referer) {
  if (!volumeListPath) return "";
  let path = volumeListPath;
  if (path.includes("sortOrder=")) {
    path = path.replace(/sortOrder=[A-Z]+/, "sortOrder=ASC");
  } else {
    path += (path.includes("?") ? "&" : "?") + "sortOrder=ASC";
  }
  const url = path.startsWith("http") ? path : `https://series.naver.com${path}`;
  try {
    const raw = await fetchHtml(url, {
      headers: { Referer: referer, "X-Requested-With": "XMLHttpRequest" },
    });
    return extractEarliestDate(raw);
  } catch (err) {
    console.warn(`[네이버시리즈-단행본] 회차 목록 조회 실패: ${err.message} - ${url}`);
    return "";
  }
}

/** YYYY-MM-DD 두 날짜의 차이가 0~days일이면 true (미래 날짜는 false). */
export function isWithinDays(dateStr, days, todayStr) {
  const toUtc = (s) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const diff = (toUtc(todayStr) - toUtc(dateStr)) / 86400000;
  return diff >= 0 && diff <= days;
}

export function todayKoreaDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${v.year}-${v.month}-${v.day}`;
}
