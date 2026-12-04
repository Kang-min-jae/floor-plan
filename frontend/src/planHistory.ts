// 리비전 비교 — "적용해서 다시 만들기" 직전의 Plan을 이 브라우저에 남겨 두었다가, 새 리비전과 요소 ID로 비교해
// 무엇이 바뀌었는지(값이 바뀐 것·지운 것·새로 생긴 것) 보여 준다.
// 왜 브라우저에: 서버는 최신 리비전의 Plan만 돌려준다. 그래서 적용한 브라우저에서만 비교할 수 있다(다른 기기에서는 결과 파일만).
// 서버는 보충 입력 전후로 기존 요소 ID를 바꾸지 않는다(autobim-be 규약) — ID가 같으면 같은 벽·문·창이다.
import type { Opening, Plan, Wall } from "./api";

const KEY = "autobim.planRev.v1";
const MAX = 12; // 남겨 둘 Plan 개수(작업·리비전 합쳐서) — Plan 하나가 수십 KB라 localStorage 한도 안에서

type Store = Record<string, Plan>; // `${jobId}:${rev}` → Plan

function read(): Store {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" ? (v as Store) : {};
  } catch {
    return {};
  }
}

/** 적용 직전에 부른다: 지금 보이는 리비전의 Plan을 남긴다 */
export function savePlanRev(jobId: string, rev: number, plan: Plan) {
  try {
    const s = read();
    s[`${jobId}:${rev}`] = plan;
    const keys = Object.keys(s);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX))) delete s[k]; // 오래된 것부터
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // 꽉 찼거나 막혀 있으면 비교만 못 한다
  }
}

/** rev 바로 앞에 남겨 둔 리비전(없으면 null) */
export function prevPlanRev(jobId: string, rev: number): { rev: number; plan: Plan } | null {
  const s = read();
  let best: { rev: number; plan: Plan } | null = null;
  for (const [k, plan] of Object.entries(s)) {
    const [id, r] = k.split(":");
    const n = Number(r);
    if (id === jobId && n < rev && (!best || n > best.rev)) best = { rev: n, plan };
  }
  return best;
}

export type PlanDiff = {
  changed: Map<string, string[]>; // 요소 ID → 바뀐 내용 ("폭 700 → 900 mm")
  added: string[];
  removedWalls: Wall[];
  removedOpenings: Opening[];
  scale: string | null; // 축척이 바뀌었으면 "1 px = 10.0 → 12.5 mm"
  count: number;
};

const FIELD: Record<string, string> = { thickness: "두께", height: "높이", kind: "종류", type: "종류", position: "위치", width: "폭", sill_height: "창대 높이", wall_id: "붙은 벽", start: "시작점", end: "끝점" };
const KIND: Record<string, string> = { exterior: "외벽", interior: "내벽", unknown: "미상", door: "문", window: "창" };
const num = (v: number) => Math.round(v).toLocaleString("ko-KR");
const show = (_k: string, v: unknown) => {
  if (typeof v === "number") return num(v);
  if (typeof v === "string") return KIND[v] ?? v;
  if (v && typeof v === "object" && "x" in v && "y" in v) { const p = v as { x: number; y: number }; return `(${num(p.x)}, ${num(p.y)})`; }
  return String(v);
};

/** 두 Plan을 요소 ID로 비교한다. 1mm 미만 차이는 같은 것으로 본다 */
export function diffPlans(a: Plan, b: Plan): PlanDiff {
  const changed = new Map<string, string[]>();
  const same = (x: unknown, y: unknown): boolean => {
    if (typeof x === "number" && typeof y === "number") return Math.abs(x - y) < 1;
    if (x && y && typeof x === "object" && typeof y === "object") return same((x as { x: number }).x, (y as { x: number }).x) && same((x as { y: number }).y, (y as { y: number }).y);
    return x === y;
  };
  const cmp = <T extends { id: string }>(olds: T[], news: T[], fields: (keyof T)[]) => {
    const om = new Map(olds.map((o) => [o.id, o]));
    const added: string[] = [];
    for (const n of news) {
      const o = om.get(n.id);
      if (!o) { added.push(n.id); continue; }
      const lines = fields.filter((f) => !same(o[f], n[f])).map((f) => `${FIELD[f as string] ?? String(f)} ${show(f as string, o[f])} → ${show(f as string, n[f])}${typeof n[f] === "number" ? " mm" : ""}`);
      if (lines.length) changed.set(n.id, lines);
    }
    const nm = new Set(news.map((n) => n.id));
    return { added, removed: olds.filter((o) => !nm.has(o.id)) };
  };
  const w = cmp(a.walls, b.walls, ["start", "end", "thickness", "height", "kind"]);
  const o = cmp(a.openings, b.openings, ["type", "wall_id", "position", "width", "height", "sill_height"]);
  const sa = a.scale.mm_per_px, sb = b.scale.mm_per_px;
  const scale = sa && sb && Math.abs(sa - sb) / sa > 0.001 ? `1 px = ${sa.toFixed(2)} → ${sb.toFixed(2)} mm` : null;
  // 축척이 바뀌면 모든 좌표가 함께 바뀐다 — 그때는 좌표 차이는 목록에서 빼고 축척 한 줄로 알린다
  if (scale) for (const [id, lines] of changed) { const keep = lines.filter((l) => !/^(시작점|끝점|위치|두께|폭) /.test(l)); if (keep.length) changed.set(id, keep); else changed.delete(id); }
  const added = [...w.added, ...o.added];
  return { changed, added, removedWalls: w.removed, removedOpenings: o.removed, scale, count: changed.size + added.length + w.removed.length + o.removed.length + (scale ? 1 : 0) };
}
