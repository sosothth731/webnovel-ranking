import http from "node:http";
import { fetchJson, fetchHtml } from "../src/lib/http.js";

let failed = 0;
function check(name, cond, extra = "") {
  console.log(`${cond ? "✅" : "❌"} ${name}${cond ? "" : ` ${extra}`}`);
  if (!cond) failed++;
}

// 1) 연결 자체가 안 될 때: "fetch failed"만이 아니라 원인 코드와 호스트가 보여야 하고, 쿼리스트링(비밀값)은 숨겨져야 한다
// (fetch가 막아 두는 포트(1 등)는 쓰지 않고, 방금 열었다 닫은 포트를 쓴다)
const probe = http.createServer();
await new Promise((r) => probe.listen(0, "127.0.0.1", r));
const closedPort = probe.address().port;
await new Promise((r) => probe.close(r));
try {
  await fetchJson(`http://127.0.0.1:${closedPort}/secret/path?token=SECRET123`, { retries: 0 });
  check("연결 거부는 예외가 된다", false);
} catch (err) {
  console.log("  메시지:", err.message);
  check("네트워크 오류 표시", err.message.startsWith("네트워크 오류:"), err.message);
  check("원인 코드(ECONNREFUSED)가 포함된다", err.message.includes("ECONNREFUSED"), err.message);
  check("호스트가 포함된다", err.message.includes(`127.0.0.1:${closedPort}`), err.message);
  check("쿼리스트링/경로(비밀값)는 로그에 남지 않는다", !err.message.includes("SECRET123") && !err.message.includes("/secret"), err.message);
}

// 2) 로컬 서버로 재시도 동작과 옵션 전달 확인: 처음 2번은 500, 그다음 200
let hits = 0;
let sawRetryHeader = false;
const server = http.createServer((req, res) => {
  hits++;
  if (req.headers["retries"] !== undefined) sawRetryHeader = true;
  if (hits <= 2) {
    res.writeHead(500);
    res.end("no");
  } else {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const t0 = Date.now();
const json = await fetchJson(`${base}/x`, { retries: 3, retryDelayMs: 20 });
check("재시도 끝에 성공 응답을 받는다", json.ok === true);
check("서버에는 3번 요청이 갔다(500, 500, 200)", hits === 3, `hits=${hits}`);
check("retryDelayMs가 대기 시간에 반영된다(짧게 지정하면 빨리 끝남)", Date.now() - t0 < 2000);
check("retries/retryDelayMs 옵션이 fetch 요청 자체에는 섞이지 않는다", sawRetryHeader === false);

// 3) HTTP 오류는 기존 형식 그대로("HTTP 500 ...")
hits = -100; // 계속 500이 나오게
let httpMsg = "";
try {
  await fetchHtml(`${base}/y`, { retries: 0 });
} catch (err) {
  httpMsg = err.message;
}
check("HTTP 오류는 'HTTP 500' 형식을 유지한다(네트워크 오류로 감싸지 않음)", httpMsg.startsWith("HTTP 500"), httpMsg);

server.close();
if (failed) {
  console.error(`\n❌ ${failed}건 실패`);
  process.exitCode = 1;
} else {
  console.log("\n✅ HTTP 래퍼 테스트 전체 통과");
}
