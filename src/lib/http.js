const DEFAULT_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
};

/**
 * 네트워크 단계에서 실패한(HTTP 응답 자체를 받지 못한) 오류를 읽기 쉽게 감싼다.
 * Node의 fetch는 연결 거부·DNS 실패·타임아웃·TLS 오류를 전부 "fetch failed"로만 알려주고
 * 진짜 원인은 error.cause에 숨기므로, 그 코드(ECONNRESET, ENOTFOUND, UND_ERR_CONNECT_TIMEOUT 등)를 꺼내 붙인다.
 * 주소의 쿼리스트링(비밀값이 들어 있을 수 있음)은 로그에 남기지 않고 호스트만 적는다.
 */
function describeNetworkError(err, url) {
  if (typeof err?.message === "string" && err.message.startsWith("HTTP ")) return err;
  const cause = err?.cause;
  const detail = [cause?.code, cause?.message].filter(Boolean).join(" ");
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    host = "(주소 형식 오류)";
  }
  const wrapped = new Error(
    `네트워크 오류: ${err?.message ?? err}${detail ? ` [${detail}]` : ""} - ${host}`
  );
  wrapped.cause = err;
  return wrapped;
}

/**
 * 실패 시 재시도하는 fetch 래퍼. 기본은 최대 2회(0.8초, 1.6초 간격).
 * options.retries / options.retryDelayMs 로 횟수와 기본 대기 시간을 바꿀 수 있다
 * (대기 시간은 시도 횟수에 비례해 늘어난다). 이 두 값은 fetch 자체에는 전달되지 않는다.
 */
async function fetchWithRetry(url, options = {}, retries = 2) {
  const { retries: optRetries, retryDelayMs, ...fetchOptions } = options;
  const maxRetries = optRetries ?? retries;
  const baseDelay = retryDelayMs ?? 800;
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, {
        ...fetchOptions,
        headers: { ...DEFAULT_HEADERS, ...(fetchOptions.headers || {}) },
      });
      if (!res.ok) {
        const diag = ["server", "cf-ray", "cf-mitigated"]
          .map((h) => (res.headers.get(h) ? `${h}=${res.headers.get(h)}` : ""))
          .filter(Boolean)
          .join(" ");
        throw new Error(`HTTP ${res.status} ${res.statusText}${diag ? ` [${diag}]` : ""} - ${url}`);
      }
      return res;
    } catch (err) {
      lastError = describeNetworkError(err, url);
      if (attempt < maxRetries) {
        await sleep(baseDelay * (attempt + 1));
      }
    }
  }
  throw lastError;
}

export async function fetchHtml(url, options = {}) {
  const res = await fetchWithRetry(url, options);
  return res.text();
}

export async function fetchJson(url, options = {}) {
  const res = await fetchWithRetry(url, {
    ...options,
    headers: { Accept: "application/json", ...(options.headers || {}) },
  });
  return res.json();
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 텍스트 안에서 #키워드 형태를 모두 뽑아 공백으로 구분된 문자열로 반환.
 * 하나도 없으면 빈 문자열.
 */
export function extractHashtags(text) {
  if (!text) return "";
  const matches = text.match(/#[^\s#,]+/g);
  return matches ? [...new Set(matches)].join(" ") : "";
}

/**
 * 텍스트 안에서 4.7(1,664) 같은 "별점(리뷰수)" 패턴을 찾아 { rating, reviewCount } 반환.
 * 없으면 둘 다 빈 문자열.
 */
export function extractRatingAndReviewCount(text) {
  if (!text) return { rating: "", reviewCount: "" };
  const match = text.match(/(\d(?:\.\d)?)\s*\(([\d,]+)\)/);
  if (!match) return { rating: "", reviewCount: "" };
  return { rating: match[1], reviewCount: match[2] };
}

/**
 * 텍스트에서 YYYY.MM.DD / YYYY-MM-DD 형태의 가장 이른 날짜를 찾아 YYYY-MM-DD로 반환.
 * 없으면 빈 문자열.
 */
export function extractEarliestDate(text) {
  if (!text) return "";
  const matches = [...text.matchAll(/(\d{4})[.\-](\d{2})[.\-](\d{2})/g)];
  if (!matches.length) return "";
  const dates = matches.map((m) => `${m[1]}-${m[2]}-${m[3]}`).sort();
  return dates[0];
}
