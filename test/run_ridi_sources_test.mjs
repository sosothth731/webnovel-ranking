import { RIDI_SOURCES, collectRidibooksEbook, collectRidibooksWebnovel } from "../src/scrapers/ridibooks.js";

let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "✅" : "❌"} ${name}${ok ? "" : ` ${extra}`}`); if (!ok) failed++; };

check("e북 목록 주소", RIDI_SOURCES.ebook.listUrl === "https://ridibooks.com/bestsellers/romance", RIDI_SOURCES.ebook.listUrl);
check("웹소설 목록 주소", RIDI_SOURCES.webnovel.listUrl === "https://ridibooks.com/bestsellers/romance_serial", RIDI_SOURCES.webnovel.listUrl);
check("플랫폼 이름(CSV '플랫폼' 열 값)", RIDI_SOURCES.ebook.platform === "리디북스(e북)" && RIDI_SOURCES.webnovel.platform === "리디북스(웹소설)");
check("두 수집 함수가 export 된다", typeof collectRidibooksEbook === "function" && typeof collectRidibooksWebnovel === "function");
check("두 플랫폼 이름이 서로 다르다", RIDI_SOURCES.ebook.platform !== RIDI_SOURCES.webnovel.platform);
if (failed) { process.exitCode = 1; console.error(`\n❌ ${failed}건 실패`); } else console.log("\n✅ 리디 소스 설정 테스트 통과");
