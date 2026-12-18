import * as cheerio from "cheerio";
import { fetchHtml, sleep, extractRatingAndReviewCount, extractEarliestDate } from "../lib/http.js";
import { deepFindArray, findEarliestDateField } from "../lib/deepFind.js";
import { fetchHtmlViaBrowser } from "../lib/browser.js";

// 리디북스 로맨스 베스트셀러는 "웹소설"과 "e북"이 서로 다른 목록이라 따로 수집한다.
// (플랫폼 이름이 CSV의 "플랫폼" 열에 그대로 저장된다. 예전 데이터는 e북 목록으로 쌓였고 이름이 "리디북스"였다.)
// 주소를 바꿔야 할 때는 코드를 고치지 않고 환경변수 RIDI_EBOOK_URL / RIDI_WEBNOVEL_URL 로 덮어쓸 수 있다.
export const RIDI_SOURCES = {
  ebook: {
    platform: "리디북스(e북)",
    listUrl: process.env.RIDI_EBOOK_URL || "https://ridibooks.com/bestsellers/romance",
  },
  webnovel: {
    platform: "리디북스(웹소설)",
    listUrl: process.env.RIDI_WEBNOVEL_URL || "https://ridibooks.com/bestsellers/romance_serial",
  },
};
const REQUEST_DELAY_MS = Number(process.env.REQUEST_DELAY_MS || 500);

// 리디북스가 HTTP 403(Forbidden)으로 막는 경우를 줄이기 위해, 실제 브라우저가 페이지를 열 때
// 보내는 것과 비슷한 헤더를 추가로 붙인다. (UA/Accept-Language만 보내면 봇으로 의심받기 쉽다.)
// 주의: IP 대역 자체를 차단하는 경우(GitHub Actions 서버 IP 등)에는 헤더만으로는 해결되지 않는다.
const RIDI_HEADERS = {
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  Referer: "https://ridibooks.com/",
  "Upgrade-Insecure-Requests": "1",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "same-origin",
  "Sec-Fetch-User": "?1",
};

let warnedNoBrowser = false;

/**
 * 리디북스 페이지를 가져온다. Node fetch는 403으로 막히는 경우가 있어서 기본은 실제
 * 브라우저(Playwright)로 열고, 브라우저를 쓸 수 없는 환경이면 일반 fetch로 되돌아간다.
 * 환경변수 RIDI_USE_BROWSER=0 이면 브라우저를 쓰지 않는다.
 */
async function fetchRidiHtml(url) {
  if (process.env.RIDI_USE_BROWSER !== "0") {
    try {
      return await fetchHtmlViaBrowser(url);
    } catch (err) {
      if (err.code !== "BROWSER_UNAVAILABLE") throw err;
      if (!warnedNoBrowser) {
        warnedNoBrowser = true;
        console.warn(`[리디북스] ${err.message} → 일반 요청으로 시도합니다.`);
      }
    }
  }
  return fetchHtml(url, { headers: RIDI_HEADERS });
}

export const collectRidibooksEbook = () => collectRidiBestsellers(RIDI_SOURCES.ebook);
export const collectRidibooksWebnovel = () => collectRidiBestsellers(RIDI_SOURCES.webnovel);

async function collectRidiBestsellers({ platform, listUrl }) {
  const html = await fetchRidiHtml(listUrl);
  const $ = cheerio.load(html);

  let items = extractFromNextData($);
  let usedFallback = false;

  if (!items || !items.length) {
    items = extractFromHtml($);
    usedFallback = true;
  }

  if (!items.length) {
    throw new Error(
      `${platform}: 베스트 목록에서 작품을 하나도 찾지 못했습니다. 페이지 구조가 바뀌었을 수 있습니다. (${listUrl})`
    );
  }

  if (usedFallback) {
    console.warn(
      `[${platform}] __NEXT_DATA__를 찾지 못해 HTML 직접 파싱으로 대체했습니다. 결과를 한번 검산해보세요.`
    );
  }

  const top15 = items.slice(0, 15);

  // 별점/리뷰수를 읽지 못한 작품이 많으면 목록 구조(필드 이름)가 다른 것이므로 로그로 알려 준다.
  // (웹소설 목록은 처음 수집하는 것이라 이 경고가 뜨면 알려 주세요.)
  const noRating = top15.filter((i) => !i.rating || !i.reviewCount).length;
  if (noRating >= Math.ceil(top15.length / 2)) {
    console.warn(
      `[${platform}] 별점/리뷰수를 읽지 못한 작품이 ${top15.length}건 중 ${noRating}건입니다. 목록 구조가 다를 수 있습니다.`
    );
  }

  // 론칭일과 키워드 둘 다 목록 페이지엔 없어서, 작품 상세페이지를 하나씩 더 조회합니다.
  // (한 작품당 상세페이지는 한 번만 요청하고, 그 안에서 론칭일/키워드를 같이 뽑습니다.)
  const enriched = [];
  for (let i = 0; i < top15.length; i++) {
    const item = top15[i];
    let detail = { launchDate: "", keywords: "" };
    try {
      detail = await fetchDetailInfo(item.bookId);
    } catch (err) {
      console.warn(`[${platform}] ${item.title} 상세정보 조회 실패: ${err.message}`);
    }
    enriched.push({
      platform,
      rank: i + 1,
      title: item.title,
      author: item.author,
      launchDate: detail.launchDate,
      metricType: "별점(리뷰수)",
      metricValue: item.rating && item.reviewCount ? `${item.rating}(${item.reviewCount})` : "",
      keywords: detail.keywords,
      url: item.bookId ? `https://ridibooks.com/books/${item.bookId}` : "",
    });
    await sleep(REQUEST_DELAY_MS);
  }

  return enriched;
}

/**
 * 1차 시도: Next.js가 SSR 시 페이지에 심어두는 __NEXT_DATA__ JSON에서 책 목록을 찾는다.
 * 클래스명 기반 파싱보다 사이트 리디자인에 훨씬 덜 취약하다.
 */
function extractFromNextData($) {
  const raw = $("#__NEXT_DATA__").html();
  if (!raw) return null;

  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }

  // 1순위: 실제로 확인된 정확한 경로.
  // dehydratedState.queries 안에서 queryKey[0] === 'BestSellers'인 쿼리가
  // data.bestsellers.items[] 에 랭킹 순서 그대로(0번=1위) 작품 목록을 담고 있다.
  let items = null;
  const queries = json?.props?.pageProps?.dehydratedState?.queries;
  if (Array.isArray(queries)) {
    const bestsellersQuery = queries.find(
      (q) => Array.isArray(q.queryKey) && q.queryKey[0] === "BestSellers"
    );
    items = bestsellersQuery?.state?.data?.bestsellers?.items;
  }

  // 2순위 폴백: 위 경로가 사이트 개편으로 바뀌었을 경우, 일반적인 형태로 배열을 다시 탐색.
  if (!Array.isArray(items)) {
    items = deepFindArray(
      json,
      (entry) => entry?.book?.title?.main && Array.isArray(entry?.book?.authors)
    );
  }

  if (!Array.isArray(items)) return null;

  return items.map((entry) => {
    const book = entry?.book ?? {};
    const title = book?.series?.title || book?.title?.main || "";
    const author = (book.authors || []).map((a) => a.name).filter(Boolean).join(", ");
    const bookId = book.id ?? "";

    const ratings = Array.isArray(book.ratings) ? book.ratings : [];
    const totalCount = ratings.reduce((sum, r) => sum + (r.count || 0), 0);
    const weightedSum = ratings.reduce((sum, r) => sum + (r.count || 0) * (r.rating || 0), 0);
    const avgRating = totalCount ? (weightedSum / totalCount).toFixed(1) : "";

    return {
      bookId: String(bookId),
      title,
      author,
      rating: avgRating,
      reviewCount: totalCount ? totalCount.toLocaleString("en-US") : "",
    };
  });
}

/**
 * 2차 시도(폴백): __NEXT_DATA__가 없거나 원하는 배열을 못 찾았을 때,
 * "/books/{id}" 링크를 기준으로 HTML을 직접 훑는다.
 */
function extractFromHtml($) {
  const results = [];
  const seenBookIds = new Set();

  $('a[href^="/books/"]').each((_, el) => {
    const href = $(el).attr("href") || "";
    const match = href.match(/^\/books\/(\d+)/);
    if (!match) return;
    const bookId = match[1];
    if (seenBookIds.has(bookId)) return;

    const title = $(el).text().trim();
    if (!title) return; // 이미지만 있는 링크는 건너뜀

    seenBookIds.add(bookId);

    // 해당 링크를 포함하는 li(또는 비슷한 블록) 전체 텍스트에서 부가정보 추출
    const $block = $(el).closest("li, div").length ? $(el).closest("li, div") : $(el).parent();
    const blockText = $block.text();

    const author = $block.find('a[href^="/author/"]').first().text().trim();
    const { rating, reviewCount } = extractRatingAndReviewCount(blockText);

    results.push({ bookId, title, author, rating, reviewCount });
  });

  return results;
}

/**
 * HTML 안에서 `var 이름 = { ... };` 또는 `var 이름 = [ ... ];` 형태로 심어진
 * JS 리터럴을 괄호 짝을 직접 세어가며(문자열 안의 {, }, ; 는 무시) 통째로 뽑아낸다.
 * 정규식으로 잘라내면 문자열 값 안에 든 특수문자 때문에 깨지기 쉬워서 이 방식을 쓴다.
 */
function extractBalancedJsLiteral(html, varDeclaration, openChar, closeChar) {
  const declIdx = html.indexOf(varDeclaration);
  if (declIdx === -1) return null;
  const start = html.indexOf(openChar, declIdx);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let quoteChar = "";
  let escaped = false;

  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (c === "\\") {
        escaped = true;
      } else if (c === quoteChar) {
        inString = false;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      inString = true;
      quoteChar = c;
      continue;
    }
    if (c === openChar) {
      depth++;
    } else if (c === closeChar) {
      depth--;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * "20260807235959"(14자리), "20260807"(8자리), "2026-08-07 07:00:12" 등
 * 리디북스 상세페이지의 다양한 날짜 문자열 포맷을 YYYY-MM-DD로 통일한다.
 */
export function normalizeRidiDate(raw) {
  if (!raw) return null;
  const s = String(raw);
  let m = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/(\d{4})[-.](\d{2})[-.](\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

/**
 * 론칭일(=시리즈 1화/1권이 등록된 날짜)을 상세페이지에 심어진 `var bookDetail = {...}`,
 * `var seriesBookListJson = [...]` 안의 날짜 필드들에서 뽑아, 그중 가장 이른 날짜를 고른다.
 *
 * 실측으로 확인된 것: 리디북스 개별 책 상세페이지(/books/{id})는 __NEXT_DATA__ 기반이 아니라
 * 서버가 렌더링한 <script> 태그 안에 `var bookDetail = {...}`, `var seriesBookListJson = [...]`
 * 형태로 작품 정보를 직접 심어둔다 (베스트셀러 "목록" 페이지와는 다른 구조). 그래서 기존에
 * "발행일/등록일" 같은 라벨 텍스트를 화면에서 찾던 방식은 엉뚱한 날짜(예: 약관 개정일처럼
 * 페이지 어딘가에 있는 무관한 날짜)를 잘못 집어올 수밖에 없었다.
 *
 * pub_date/reg_date/open_date/ridi_open_date 중 어떤 필드가 항상 존재하는지 100% 보장할 수
 * 없어서, 존재하는 걸 전부 모아 가장 이른 날짜를 쓰는 방식으로 방어적으로 짰다. 시리즈가 여러
 * 권이면 seriesBookListJson의 각 권 날짜도 같이 비교해서, 상세페이지가 1권이 아닌 다른 권으로
 * 열려도 시리즈 전체의 가장 이른(=최초 등록) 날짜를 찾는다.
 */
export function extractLaunchDateFromInlineScript(html) {
  const candidates = [];

  const bookDetailRaw = extractBalancedJsLiteral(html, "var bookDetail", "{", "}");
  if (bookDetailRaw) {
    try {
      const bookDetail = JSON.parse(bookDetailRaw);
      candidates.push(
        bookDetail?.pub_date,
        bookDetail?.reg_date,
        bookDetail?.open_date,
        bookDetail?.property_info?.ridi_open_date,
        bookDetail?.property_info?.paper_pub_date
      );
    } catch {
      // JSON 파싱 실패 시 무시하고 아래 seriesBookListJson/폴백으로 계속 진행
    }
  }

  const seriesListRaw = extractBalancedJsLiteral(html, "var seriesBookListJson", "[", "]");
  if (seriesListRaw) {
    try {
      const seriesList = JSON.parse(seriesListRaw);
      if (Array.isArray(seriesList)) {
        for (const vol of seriesList) {
          candidates.push(
            vol?.reg_date,
            vol?.open_date,
            vol?.property_info?.ridi_open_date,
            vol?.property_info?.paper_pub_date
          );
        }
      }
    } catch {
      // JSON 파싱 실패 시 무시
    }
  }

  const normalized = candidates.map(normalizeRidiDate).filter(Boolean).sort();
  return normalized.length ? normalized[0] : null;
}

/**
 * "발행일" 같은 라벨 글자를 가진 요소를 찾아서, 그 안(라벨+값이 한 덩어리인 경우)이나
 * 바로 다음 형제 요소들, 혹은 부모의 다음 형제 블록에서 날짜를 찾는다.
 * 정확한 태그 구조(dt/dd, th/td 등)를 몰라도 동작하도록 만든 범용 탐색 방식이다.
 *
 * 주의: 실측 결과 리디북스 개별 책 상세페이지에서는 이 방식이 페이지 어딘가의 무관한 날짜를
 * 잘못 집어오는 문제가 확인되어, extractLaunchDateFromInlineScript()가 실패했을 때만 쓰는
 * 최후의 폴백으로 격하시켰다.
 */
function extractDateNearLabel($, labelPattern) {
  let result = null;
  $("*").each((_, el) => {
    if (result) return;
    const $el = $(el);
    if ($el.children().length > 0) return; // 텍스트만 있는 최하위 요소 위주로 검사(중복 매칭 방지)
    const text = $el.text().trim();
    if (!text || !labelPattern.test(text)) return;

    // 라벨과 값이 같은 요소 안에 함께 있는 경우: "발행일 2023.05.12" 또는 "발행일 : 2023.05.12"
    const inline = extractEarliestDate(text);
    if (inline) {
      result = inline;
      return;
    }

    // 라벨 다음에 오는 형제 요소 몇 개 안에서 찾기 (라벨/값이 나뉜 구조)
    let sib = $el.next();
    for (let i = 0; i < 3 && sib.length && !result; i++, sib = sib.next()) {
      const d = extractEarliestDate(sib.text());
      if (d) result = d;
    }
    if (result) return;

    // 부모를 감싸는 다음 형제 블록에서 찾기 (라벨/값이 각각 다른 상위 블록에 있는 구조)
    const parentSib = $el.parent().next();
    if (parentSib.length) {
      const d = extractEarliestDate(parentSib.text());
      if (d) result = d;
    }
  });
  return result;
}

// 거의 모든 로맨스 책 상세페이지에 공통으로 붙는 사이트 전역 카테고리 라벨.
// meta keywords 태그 맨 앞에 항상 끼어있어서, 작품 고유 키워드가 아니므로 제외한다.
const GENERIC_KEYWORDS = new Set(["ebook", "전자책", "로맨스 e북", "e북", "웹소설", "로맨스 웹소설"]);

async function fetchDetailInfo(bookId) {
  if (!bookId) return { launchDate: "", keywords: "" };
  const html = await fetchRidiHtml(`https://ridibooks.com/books/${bookId}`);
  const $ = cheerio.load(html);

  // 키워드: <meta name="keywords" content="ebook,전자책,...,절륜남,순진녀,..."> 에서 가져온다.
  // 화면에 보이는 "이 작품의 키워드" 섹션과 동일한 내용이 여기 쉼표로 나열되어 있다(실측 확인됨).
  const keywordsRaw = $('meta[name="keywords"]').attr("content") || "";
  const keywords = keywordsRaw
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean)
    .filter((k) => !GENERIC_KEYWORDS.has(k))
    .map((k) => `#${k}`)
    .join(" ");

  // 론칭일: 1순위로 상세페이지 <script>에 심어진 bookDetail/seriesBookListJson의
  // 실제 등록일 필드를 쓴다 (실측 확인된 정확한 구조). 혹시 이 구조가 없는 페이지가
  // 섞여 있을 경우에만 예전 방식(라벨 근접 탐색 → __NEXT_DATA__ → 페이지 전체 최후수단)으로 폴백한다.
  let launchDate = extractLaunchDateFromInlineScript(html);

  if (!launchDate) {
    const labelPattern = /발행일|등록일|출간일|최초\s*등록|연재\s*시작/;
    launchDate = extractDateNearLabel($, labelPattern);
  }

  if (!launchDate) {
    const nextDataRaw = $("#__NEXT_DATA__").html();
    if (nextDataRaw) {
      try {
        launchDate = findEarliestDateField(JSON.parse(nextDataRaw));
      } catch {
        // JSON 파싱 실패 시 아래 최후 수단으로 계속 진행
      }
    }
  }

  if (!launchDate) {
    launchDate = extractEarliestDate($.text());
  }

  return { launchDate: launchDate || "", keywords };
}
