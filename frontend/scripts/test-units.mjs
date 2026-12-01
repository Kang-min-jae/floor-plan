// 순수 함수 테스트 — 객체별 점검(checks.ts), 도면 덩어리 찾기(sheet.ts), 건물 쌓기(building.ts), 내 기록(history.ts).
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
    contents: `export * from "./checks"; export { findBlobs, findRegions } from "./sheet"; export { stackOnto, unstack, siteLabels, decodeSite, siteHash } from "./building"; export { parseHistory, addItem, HISTORY_MAX } from "./history";`,
    resolveDir: fileURLToPath(new URL("../src/", import.meta.url)),
    loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: join(dir, "out.mjs"), logLevel: "error",
  define: { "import.meta.env": "{}" }, // api.ts가 읽는 Vite 환경 값 — 테스트에서는 비워 둔다
});
const { checkPlan, hasOtherPlans, findBlobs, findRegions, stackOnto, unstack, siteLabels, decodeSite, siteHash, parseHistory, addItem, HISTORY_MAX } = await import(pathToFileURL(join(dir, "out.mjs")).href);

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
