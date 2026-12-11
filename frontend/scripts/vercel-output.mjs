// Vercel 배포용 출력 만들기 (Build Output API v3).
//
// 왜: Vercel 화면은 https인데 백엔드는 http://서버:8080이라 브라우저가 직접 부르면 막힌다(혼합 콘텐츠).
// 그래서 /api·/health를 Vercel이 서버 쪽에서 백엔드로 넘기게(프록시) 한다 — OCI의 Caddy와 같은 역할.
// 백엔드 주소는 레포에 두지 않고 Vercel 환경 변수 BACKEND_ORIGIN에만 둔다. vercel.json은 환경 변수를
// 읽지 못하므로, 빌드가 끝난 뒤 이 스크립트가 dist를 .vercel/output으로 옮기며 넘기기 규칙을 만든다.
//
// 쓰는 법: npm run build:vercel  (Vercel이 frontend/vercel.json의 buildCommand로 부른다)
// 로컬 확인: BACKEND_ORIGIN=http://127.0.0.1:8080 node scripts/vercel-output.mjs
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const out = join(root, ".vercel", "output");

/** "http(s)://호스트[:포트]"만 받는다. 경로·쿼리·계정 정보가 붙으면 넘기기 주소가 어긋나므로 거절. */
export function parseOrigin(raw) {
  const value = (raw ?? "").trim().replace(/\/+$/, "");
  if (!value) throw new Error("BACKEND_ORIGIN이 비어 있어요. Vercel 프로젝트 설정 → Environment Variables에 넣어 주세요 (예: http://서버주소:8080).");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("BACKEND_ORIGIN 형식이 틀렸어요. http://호스트:포트 모양으로 넣어 주세요.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("BACKEND_ORIGIN은 http:// 또는 https://로 시작해야 해요.");
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("BACKEND_ORIGIN에는 경로·쿼리 없이 주소와 포트만 넣어 주세요 (끝의 /api도 빼고).");
  return url.origin;
}

/** 규칙 순서가 곧 우선순위다. headers + continue는 응답 헤더만 붙이고 다음 규칙으로 넘어간다. */
export function routes(origin) {
  return [
    {
      src: "^/(.*)$",
      headers: {
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "frame-ancestors 'none'",
      },
      continue: true,
    },
    // vite가 내용 해시를 붙인 파일 → 오래 캐시해도 낡지 않는다. index.html은 Vercel 기본값(매번 확인)
    { src: "^/assets/(.*)$", headers: { "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
    // API는 사용자마다 다르다(로그인 토큰). 백엔드가 Cache-Control을 보내지 않으므로 CDN에 남지 않는다.
    { src: "^/api/(.*)$", dest: `${origin}/api/$1` },
    { src: "^/health$", dest: `${origin}/health` },
    { handle: "filesystem" },
  ];
}

function main() {
  const origin = parseOrigin(process.env.BACKEND_ORIGIN);
  if (!existsSync(join(dist, "index.html"))) throw new Error("dist/index.html이 없어요. npm run build를 먼저 돌려야 해요.");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(dist, join(out, "static"), { recursive: true });
  writeFileSync(join(out, "config.json"), JSON.stringify({ version: 3, routes: routes(origin) }, null, 2) + "\n");
  // 주소 자체는 찍지 않는다(빌드 로그가 팀원·미리보기 링크로 퍼질 수 있음)
  console.log(`vercel-output: .vercel/output 만듦 — /api·/health → BACKEND_ORIGIN(${new URL(origin).protocol}//…)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (e) {
    console.error(`vercel-output: ${e.message}`);
    process.exit(1);
  }
}
