// 순수 함수 테스트 — 객체별 점검(checks.ts), 도면 덩어리 찾기(sheet.ts), 건물 쌓기(building.ts), 내 기록(history.ts), Vercel 넘기기 규칙(vercel-output.mjs).
// 실행: npm test  (esbuild로 TS를 묶어 node --test로 돌린다. esbuild는 vite가 함께 설치한다)
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "autobim-test-"));
// 시작 코드를 파일로 쓰지 않고 esbuild에 바로 넘긴다(stdin). src 기준 상대 경로라 Windows·macOS·Linux에서 똑같이 찾는다.
// (전에는 URL.pathname을 썼는데 Windows에서 "/C:/…"가 돼 esbuild가 파일을 못 찾았다)
await build({
  stdin: {
    contents: `export * from "./checks"; export { findBlobs, findRegions } from "./sheet"; export { stackOnto, unstack, siteLabels, decodeSite, siteHash } from "./building"; export { parseHistory, addItem, HISTORY_MAX } from "./history"; export { review } from "./rules"; export { fixForCheck, fixForRisk, stairStepsFor } from "./fixes"; export { diffPlans } from "./planHistory"; export { previewPlan, emptyDraft } from "./draft"; export { parseStoredAuth, errorFrom, fileNeedsAuth } from "./api"; export { validateLogin } from "./auth";`,
    resolveDir: fileURLToPath(new URL("../src/", import.meta.url)),
    loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: join(dir, "out.mjs"), logLevel: "error",
  define: { "import.meta.env": "{}" }, // api.ts가 읽는 Vite 환경 값 — 테스트에서는 비워 둔다
});
const { checkPlan, hasOtherPlans, findBlobs, findRegions, stackOnto, unstack, siteLabels, decodeSite, siteHash, parseHistory, addItem, HISTORY_MAX, review, fixForCheck, fixForRisk, stairStepsFor, diffPlans, previewPlan, emptyDraft, parseStoredAuth, errorFrom, fileNeedsAuth, validateLogin } = await import(pathToFileURL(join(dir, "out.mjs")).href);

// 8m × 5m 방 하나: 외벽 4개 + 문 1개 + 창 1개
const wall = (id, x0, y0, x1, y1, o = {}) => ({ id, start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: 200, height: 2400, kind: "exterior", confidence: 0.9, ...o });
const opening = (id, wall_id, position, o = {}) => ({ id, type: "door", wall_id, position, width: 900, height: 2100, sill_height: 0, confidence: 0.9, ...o });
const room = (extra = {}) => ({
  schema_version: "1.0", units: "mm", source: { type: "image", filename: "t.png", width_px: 1, height_px: 1 }, scale: { source: "user", estimated: false, mm_per_px: 10 },
  walls: [wall("w1", 0, 0, 8000, 0), wall("w2", 8000, 0, 8000, 5000), wall("w3", 8000, 5000, 0, 5000), wall("w4", 0, 5000, 0, 0)],
  openings: [opening("o1", "w1", 2000), opening("o2", "w3", 4000, { type: "window", width: 1200, height: 1200, sill_height: 900 })],
  review_items: [], ...extra,
});
const codes = (plan) => checkPlan(plan).map((c) => `${c.id}:${c.code}`).sort();

test("멀쩡한 방은 아무것도 걸리지 않는다", () => assert.deepEqual(codes(room()), []));

test("문·창: 벽 밖, 겹침, 벽보다 높음, 붙은 벽 없음", () => {
  const p = room();
  p.openings.push(opening("o3", "w1", 7900)); // 8000 벽에서 7450~8350 → 밖
  p.openings.push(opening("o4", "w1", 2300)); // o1(1550~2450)과 겹침
  p.openings.push(opening("o5", "w2", 2500, { type: "window", height: 2000, sill_height: 900 })); // 2900 > 2400
  p.openings.push(opening("o6", "w9", 100));
  const c = codes(p);
  for (const want of ["o3:opening_outside", "o1:opening_overlap", "o4:opening_overlap", "o5:opening_too_tall", "o6:opening_no_wall"]) assert.ok(c.includes(want), want);
  assert.ok(!c.includes("o2:opening_outside"));
});

test("벽: 너무 짧음, 떨어짐, 외벽 안 닫힘, 겹침, 두께", () => {
  const p = room();
  p.walls.push(wall("w5", 3000, 2000, 3050, 2000, { kind: "interior", thickness: 120 })); // 50mm
  p.walls.push(wall("w6", 3000, 1500, 5000, 1500, { kind: "interior", thickness: 120 })); // 방 한가운데 떠 있음
  p.walls.push(wall("w7", 0, 0, 5000, 0)); // w1과 겹침
  p.walls[1] = wall("w2", 8000, 0, 8000, 3000); // 외벽이 w3에 닿지 않음
  p.walls.push(wall("w8", 4000, 0, 4000, 5000, { kind: "interior", thickness: 900 }));
  const c = codes(p);
  for (const want of ["w5:wall_too_short", "w6:wall_detached", "w7:wall_duplicate", "w2:exterior_open", "w3:exterior_open", "w8:wall_thickness"]) assert.ok(c.includes(want), `${want} in ${c}`);
  assert.ok(!c.some((x) => x.startsWith("w8:wall_detached")), "양 끝이 외벽에 닿은 내벽은 떨어진 벽이 아니다");
});

test("T자로 닿은 내벽은 정상(끝이 외벽 면에서 멈춤)", () => {
  const p = room();
  p.walls.push(wall("w5", 4000, 100, 4000, 4900, { kind: "interior", thickness: 120 })); // 외벽 중심선에서 100 떨어져 끝남
  assert.deepEqual(codes(p), []);
});

test("도면 전체: 외벽 없음 · 문 없음, 평면 여러 개 알림", () => {
  const p = room({ openings: [] });
  p.walls = p.walls.map((w) => ({ ...w, kind: "interior" }));
  assert.deepEqual(codes(p), ["plan:no_door", "plan:no_exterior"]);
  assert.equal(hasOtherPlans(room()), false);
  assert.equal(hasOtherPlans(room({ review_items: [{ element_id: "plan", element_kind: "plan", reason: "other", message: "도면에 평면이 여러 개로 보여 가장 큰 평면만 변환했습니다", confidence: 0.5 }] })), true);
});

test("도면 덩어리 찾기: 평면 3개 + 테두리 + 작은 글자 → 평면 3개만, 읽는 순서", () => {
  const W = 200, H = 160, ink = new Uint8Array(W * H);
  const box = (x0, y0, x1, y1) => { for (let x = x0; x <= x1; x++) { ink[y0 * W + x] = ink[y1 * W + x] = 1; } for (let y = y0; y <= y1; y++) { ink[y * W + x0] = ink[y * W + x1] = 1; } };
  const plan = (x0, y0, x1, y1) => { box(x0, y0, x1, y1); box(x0 + 1, y0 + 1, x1 - 1, y1 - 1); const mx = (x0 + x1) >> 1; for (let y = y0; y <= y1; y++) ink[y * W + mx] = 1; };
  box(1, 1, W - 2, H - 2); // 종이 테두리
  plan(110, 15, 185, 65); plan(15, 15, 90, 65); plan(15, 90, 80, 140);
  for (let x = 150; x < 170; x++) ink[120 * W + x] = 1; // 글자 한 줄
  const r = findBlobs(ink, W, H, 4);
  assert.equal(r.length, 3);
  assert.ok(r[0].x < r[1].x && r[0].y < 40 && r[1].y < 40 && r[2].y > 70, JSON.stringify(r));
  assert.equal(findBlobs(ink, W, H, 2).length, 2);
});

test("평면 2개 도면: 치수선·테두리로 이어져도 2개, 평면 1개짜리는 그대로 1개", () => {
  const W = 320, H = 200;
  const mk = () => new Uint8Array(W * H);
  const box = (ink, x0, y0, x1, y1) => { for (let x = x0; x <= x1; x++) { ink[y0 * W + x] = ink[y1 * W + x] = 1; } for (let y = y0; y <= y1; y++) { ink[y * W + x0] = ink[y * W + x1] = 1; } };
  const plan = (ink, x0, y0, x1, y1) => { box(ink, x0, y0, x1, y1); box(ink, x0 + 1, y0 + 1, x1 - 1, y1 - 1); const mx = (x0 + x1) >> 1, my = (y0 + y1) >> 1; for (let y = y0; y <= y1; y++) ink[y * W + mx] = 1; for (let x = x0; x <= mx; x++) ink[my * W + x] = 1; };
  const hline = (ink, x0, x1, y) => { for (let x = x0; x <= x1; x++) ink[y * W + x] = 1; };
  // 두 평면을 가로지르는 치수선 — 전에는 한 덩어리(1개)로 봤다
  const a = mk(); plan(a, 20, 30, 145, 160); plan(a, 175, 30, 300, 160); hline(a, 20, 300, 175); hline(a, 20, 300, 18);
  assert.equal(findBlobs(a, W, H, 4).length, 1, "옛 방식은 1개(재현)");
  const ra = findRegions(a, W, H, 4);
  assert.equal(ra.length, 2); assert.ok(ra[0].x < ra[1].x, "왼쪽부터 A·B");
  // 종이 테두리 + 표제란 선 + 두 평면
  const b = mk(); box(b, 2, 2, W - 3, H - 3); hline(b, 2, W - 3, 178); plan(b, 20, 25, 145, 160); plan(b, 175, 25, 300, 160);
  assert.equal(findRegions(b, W, H, 4).length, 2);
  // 큰 평면 + 작은 평면(큰 평면의 벽이 종이 높이의 80%가 넘는다 — 그 벽까지 지우면 안 된다)
  const d = mk(); plan(d, 15, 20, 200, 185); plan(d, 225, 60, 305, 150);
  assert.equal(findRegions(d, W, H, 4).length, 2);
  // 평면 1개: 종이 폭의 80%를 차지하는 큰 평면 + 치수선 + 종이 테두리 → 나누면 안 된다
  const one = mk(); box(one, 2, 2, W - 3, H - 3); plan(one, 30, 25, 290, 170); hline(one, 30, 290, 182); for (let x = 60; x < 290; x += 40) for (let y = 25; y <= 170; y++) one[y * W + x] = 1;
  assert.equal(findRegions(one, W, H, 4).length, 1);
  // 평면 1개 + 안쪽 큰 방(세로선 없는 넓은 띠)
  const room = mk(); plan(room, 40, 30, 280, 170);
  assert.equal(findRegions(room, W, H, 4).length, 1);
});

test("건물 쌓기·떼기: 층 이름과 건물 이름표", () => {
  const f = (c) => ({ jobId: c.repeat(32), name: "1F", heightMm: 2900, stairs: [] });
  const site = { use: "apartment", stacks: [[f("a")], [f("b")], [f("c")]] };
  const s1 = stackOnto(site, 2, 0); // C를 A 위에
  assert.deepEqual(s1.stacks.map((st) => st.map((x) => x.jobId[0] + x.name)), [["a1F", "c2F"], ["b1F"]]);
  assert.deepEqual(siteLabels(s1), ["A", "B"]);
  const s2 = unstack(s1, 0, 0); // 1층(a)을 떼면 c가 1층이 되고, a는 새 건물 C
  assert.deepEqual(s2.stacks.map((st) => st.map((x) => x.jobId[0] + x.name)), [["c1F"], ["b1F"], ["a1F"]]);
  assert.deepEqual(siteLabels(s2), ["A", "B", "C"]);
  assert.equal(stackOnto(site, 1, 1), site);
  assert.equal(unstack(site, 0, 0), site, "한 층짜리는 뗄 수 없다");
  globalThis.btoa ??= (s) => Buffer.from(s, "binary").toString("base64");
  const back = decodeSite(siteHash(s2).slice(3));
  assert.deepEqual(back.stacks, s2.stacks);
  assert.equal(decodeSite("bm90LWpzb24"), null);
});

test("내 기록: 깨진 값은 버리고, 같은 작업은 앞으로, 최대 개수", () => {
  const id = (c) => c.repeat(32);
  const ok = { jobId: id("a"), filename: "a.png", at: "2026-11-30T01:00:00Z" };
  assert.deepEqual(parseHistory(null), []);
  assert.deepEqual(parseHistory("not json"), []);
  assert.deepEqual(parseHistory('{"jobId":"x"}'), [], "배열이 아니면 빈 목록");
  const raw = JSON.stringify([ok, { ...ok }, { jobId: "../etc", at: ok.at }, { jobId: id("b"), at: "어제" }, { jobId: id("c"), filename: "", at: ok.at, sheet: 3 }]);
  assert.deepEqual(parseHistory(raw), [ok, { jobId: id("c"), filename: "도면", at: ok.at }], "중복·잘못된 ID·잘못된 시각은 빼고, 빈 이름은 '도면'");
  const b = { jobId: id("b"), filename: "b.png", at: "2026-11-30T02:00:00Z" };
  assert.deepEqual(addItem([ok, b], { ...ok, at: "2026-11-30T03:00:00Z" }).map((x) => x.jobId[0]), ["a", "b"], "다시 올린 작업은 앞으로");
  assert.deepEqual(addItem([ok], b).map((x) => x.jobId[0]), ["b", "a"]);
  const many = Array.from({ length: HISTORY_MAX }, (_, i) => ({ jobId: i.toString(16).padStart(32, "0"), filename: "x", at: ok.at }));
  const next = addItem(many, b);
  assert.equal(next.length, HISTORY_MAX);
  assert.equal(next[0].jobId, b.jobId);
  assert.ok(!next.some((x) => x.jobId === many[HISTORY_MAX - 1].jobId), "가장 오래된 것이 빠진다");
});

test("위험 검토: 용도·연면적·계단 종류에 따라 법규/통상 기준이 갈린다", () => {
  // 가로 W m × 세로 H m 바깥 벽만 있는 층 + 계단 하나(폭 sw m, 길이 4m, 단 수 n)
  const fl = (Wm, Hm, stairs = [], heightMm = 2900) => ({
    jobId: "a".repeat(32), name: "1F", heightMm, index: 0, stairs,
    plan: { ...room(), walls: [wall("w1", 0, 0, Wm * 1000, 0), wall("w2", Wm * 1000, 0, Wm * 1000, Hm * 1000), wall("w3", Wm * 1000, Hm * 1000, 0, Hm * 1000), wall("w4", 0, Hm * 1000, 0, 0)], openings: [] },
  });
  const st = (sw, n = 17, kind) => ({ id: "s1", x0: 0, y0: 0, x1: 4000, y1: sw * 1000, steps: n, dir: "x+", ...(kind ? { kind } : {}) });
  const pick = (fs, title) => fs.filter((f) => f.elementId === "s1" && f.title === title).map((f) => f.level);

  // 단독주택 작은 집(층당 8×5 → 연면적 약 2×41㎡): 폭 0.7m → 법규 아님(200㎡ 이하), 통상 75cm만
  const small = review([fl(8, 5, [st(0.7)]), fl(8, 5)], "house");
  assert.deepEqual(pick(small, "계단 폭 부족"), []);
  assert.deepEqual(pick(small, "계단 폭 좁음"), ["common"]);
  // 근린생활시설 작은 건물: 폭 0.5m → 60cm 미달이지만 200㎡ 이하라 통상(참고)
  assert.deepEqual(pick(review([fl(8, 5, [st(0.5)]), fl(8, 5)], "neighborhood"), "계단 폭 부족"), ["common"]);
  // 큰 단독주택(층당 12×10, 3층 → 연면적 약 380㎡): 1층 계단의 위층 거실 합계 ≥200㎡ → 120cm가 법규. 위층 전부를 더한다(바로 위층 하나만이면 126㎡라 60cm였다)
  const big = review([fl(12, 10, [st(0.9)]), fl(12, 10), fl(12, 10)], "house");
  assert.deepEqual(pick(big, "계단 폭 부족"), ["law"]);
  assert.ok(big.find((f) => f.elementId === "s1" && f.title === "계단 폭 부족").standard.startsWith("1.20"));
  // 층고 3.2m 계단참: 큰 건물이면 법규, 작은 건물이면 통상
  assert.deepEqual(pick(review([fl(12, 10, [st(1.3, 18)], 3200), fl(12, 10), fl(12, 10)], "other"), "계단참 필요"), ["law"]);
  assert.deepEqual(pick(review([fl(8, 5, [st(1.3, 18)], 3200)], "other"), "계단참 필요"), ["common"]);

  // 공동주택: 공용 계단 폭 1.0m → 법규 위반(120cm), 세대 내 계단 폭 1.0m → 통과(75cm)
  assert.deepEqual(pick(review([fl(8, 5, [st(1.0)])], "apartment"), "계단 폭 부족"), ["law"]);
  assert.deepEqual(pick(review([fl(8, 5, [st(1.0, 17, "private")])], "apartment"), "계단 폭 부족"), []);
  // 단높이 2900/16 ≈ 181mm: 공용(18cm 이하) 위반, 세대 내(20cm 이하) 통과
  assert.deepEqual(pick(review([fl(8, 5, [st(1.3, 16)])], "apartment"), "계단 단높이 초과"), ["law"]);
  assert.deepEqual(pick(review([fl(8, 5, [st(1.0, 16, "private")])], "apartment"), "계단 단높이 초과"), []);
  // 계단참: 공용은 2m 넘으면 법규, 세대 내는 의무에서 제외(층고 2.9m → 없음)
  assert.deepEqual(pick(review([fl(8, 5, [st(1.3)])], "apartment"), "계단참 필요"), ["law"]);
  assert.deepEqual(pick(review([fl(8, 5, [st(1.0, 17, "private")])], "apartment"), "계단참 필요"), []);
});

test("고치기 제안: 벽 밖 문은 벽 안 빈자리로, 벽보다 높은 창은 높이를 맞춘다 — 담으면 점검이 사라진다", () => {
  const p = room();
  p.openings.push(opening("o3", "w1", 7900)); // 벽 밖
  p.openings.push(opening("o4", "w2", 2500, { type: "window", height: 2000, sill_height: 900 })); // 900+2000 > 2400
  let d = emptyDraft();
  for (const c of checkPlan(p)) {
    const f = fixForCheck(c, p);
    if (f && f.sure) d = f.apply(d);
  }
  const after = previewPlan(p, d);
  assert.deepEqual(checkPlan(after).map((c) => c.code).filter((c) => c === "opening_outside" || c === "opening_too_tall"), []);
  const o3 = after.openings.find((o) => o.id === "o3");
  assert.ok(o3.position + o3.width / 2 <= 8000 && Math.abs(o3.position - 2000) >= 900, "벽 안, o1과 안 겹침");
  assert.equal(after.openings.find((o) => o.id === "o4").height, 1500);
});

test("고치기 제안: 좁은 문은 벽에 자리가 있을 때만 넓힌다 · 계단 단 수", () => {
  const p = room();
  p.openings[0].width = 700;
  const risk = review([{ jobId: "j", name: "1F", heightMm: 2900, stairs: [], plan: p, index: 0 }], "apartment").find((f) => f.kind === "door");
  assert.ok(risk, "좁은 문이 걸린다");
  const f = fixForRisk(risk, p);
  assert.equal(previewPlan(p, f.apply(emptyDraft())).openings[0].width, 900);
  const tiny = room({ walls: [wall("w1", 0, 0, 800, 0)], openings: [opening("o1", "w1", 400, { width: 600 })] });
  const r2 = { ...risk, elementId: "o1" };
  assert.equal(fixForRisk(r2, tiny), null, "벽이 짧으면 제안하지 않음");
  assert.equal(stairStepsFor(2900, 180), 17);
});

test("리비전 비교: 바뀐 것·새로 생긴 것·지운 것·축척", () => {
  const a = room();
  const b = room();
  b.openings[0].width = 1000;
  b.openings.pop(); // o2 지움
  b.walls.push(wall("w9", 4000, 0, 4000, 5000, { kind: "interior" }));
  const d = diffPlans(a, b);
  assert.deepEqual([...d.changed.keys()], ["o1"]);
  assert.match(d.changed.get("o1")[0], /폭 900 → 1,000 mm/);
  assert.deepEqual(d.added, ["w9"]);
  assert.deepEqual(d.removedOpenings.map((o) => o.id), ["o2"]);
  assert.equal(d.count, 3);
  const c = room({ scale: { source: "user", estimated: false, mm_per_px: 12 } });
  c.walls = c.walls.map((w) => ({ ...w, end: { x: w.end.x * 1.2, y: w.end.y * 1.2 } }));
  const ds = diffPlans(a, c);
  assert.ok(ds.scale && ds.changed.size === 0, "축척이 바뀌면 좌표 차이는 한 줄로");
});

// ─── 로그인 (API 0.4.0) ───────────────────────────────────────────────────

test("저장된 로그인: 모양이 맞고 만료 1분 전보다 이르면만 쓴다", () => {
  const now = 1_000_000_000_000;
  const user = { id: 1, username: "alice", name: "앨리스", created_at: "2026-12-10T00:00:00Z" };
  const ok = JSON.stringify({ token: "t", exp: now + 3600_000, user });
  assert.equal(parseStoredAuth(ok, now).user.name, "앨리스");
  assert.equal(parseStoredAuth(JSON.stringify({ token: "t", exp: now + 30_000, user }), now), null); // 1분 안에 만료
  assert.equal(parseStoredAuth(JSON.stringify({ token: "t", exp: now - 1, user }), now), null);
  assert.equal(parseStoredAuth(JSON.stringify({ token: "", exp: now + 3600_000, user }), now), null);
  assert.equal(parseStoredAuth(JSON.stringify({ token: "t", exp: now + 3600_000, user: { id: "1" } }), now), null);
  assert.equal(parseStoredAuth("{깨진", now), null);
  assert.equal(parseStoredAuth(null, now), null);
});

test("오류 해석: 앱 오류는 code로, 422 배열은 부른 곳이 정한 코드로", () => {
  assert.equal(errorFrom(409, { detail: { code: "username_taken", message: "x" } }).code, "username_taken");
  assert.equal(errorFrom(401, { detail: { code: "invalid_token", message: "x" } }).message, "로그인이 만료됐어요. 다시 로그인해 주세요.");
  assert.equal(errorFrom(422, { detail: [{ loc: ["body", "name"], msg: "missing" }] }).code, "invalid_supplement"); // 보충 입력 기본값
  assert.equal(errorFrom(422, { detail: [{ loc: ["body", "name"] }] }, "invalid_input").code, "invalid_input");
  assert.equal(errorFrom(503, { detail: { code: "auth_disabled", message: "x" } }).status, 503);
  assert.equal(errorFrom(502, null).code, "502");
});

test("파일에 헤더가 필요한 작업 = 로그인해서 만든 작업(drawing_id)", () => {
  assert.equal(fileNeedsAuth({ drawing_id: "abc" }), true);
  assert.equal(fileNeedsAuth({ drawing_id: null }), false);
  assert.equal(fileNeedsAuth({}), false); // 0.3.0 서버는 칸이 없다
});

test("가입 폼 검사: 서버 규칙과 같게", () => {
  const v = (o) => ({ username: "alice_1", password: "12345678", name: "앨리스", ...o });
  assert.deepEqual(validateLogin("signup", v()), {});
  assert.ok(validateLogin("signup", v({ username: "abc" })).username); // 4자 미만
  assert.ok(validateLogin("signup", v({ username: "a".repeat(33) })).username);
  assert.ok(validateLogin("signup", v({ username: "한글아이디" })).username);
  assert.ok(validateLogin("signup", v({ password: "1234567" })).password);
  assert.ok(validateLogin("signup", v({ name: "   " })).name);
  assert.ok(validateLogin("signup", v({ name: "가".repeat(101) })).name);
  assert.deepEqual(validateLogin("login", v({ username: "abc", password: "1" })), {}); // 로그인은 비어 있는지만(규칙은 서버가)
  assert.ok(validateLogin("login", v({ password: "" })).password);
});

test("Vercel 넘기기 주소: 주소·포트만 받고, /api·/health만 백엔드로", async () => {
  const { parseOrigin, routes } = await import("./vercel-output.mjs");
  assert.equal(parseOrigin(" http://10.0.0.1:8080/ "), "http://10.0.0.1:8080");
  assert.equal(parseOrigin("https://api.example.com"), "https://api.example.com");
  for (const bad of [undefined, "", "10.0.0.1:8080", "ftp://a", "http://a:8080/api", "http://a?x=1", "http://u:p@a"]) assert.throws(() => parseOrigin(bad), undefined, String(bad));
  const r = routes("http://10.0.0.1:8080");
  const proxied = r.filter((x) => x.dest).map((x) => [x.src, x.dest]);
  assert.deepEqual(proxied, [["^/api/(.*)$", "http://10.0.0.1:8080/api/$1"], ["^/health$", "http://10.0.0.1:8080/health"]]);
  assert.deepEqual(r.at(-1), { handle: "filesystem" }); // 넘기기가 정적 파일보다 먼저
  assert.ok(r.slice(0, -1).every((x) => x.continue || x.dest)); // 헤더 규칙은 다음으로 넘어간다
});
