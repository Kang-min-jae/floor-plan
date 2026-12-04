// 고치기 제안 — 점검(checks.ts)·위험 검토(rules.ts)에서 걸린 것을 어떻게 고치면 되는지 값을 계산해 "바뀔 내용"(초안)에 담는다.
//
// 바로 서버로 보내지 않는다: 프로젝트 원칙("확실하지 않은 것은 임의로 고치지 않고 사용자에게 확인받는다")대로
// 초안에 담기만 하고, 사용자가 평면에서 미리 보고 하나씩 되돌리거나 "적용해서 다시 만들기"로 보낸다.
// 지금 백엔드 보충 입력으로 되는 수정만 쓴다: 문·창(위치·폭·높이·창대·종류), 벽(두께·높이), 지우기.
//   벽 끝점 옮기기는 API에 없어 "외벽이 닫히지 않아요"는 제안하지 않는다.
// sure = 값이 하나로 정해져 틀릴 일이 적은 것("확실한 것 모두 담기"에 들어간다). 지우기는 늘 사용자가 하나씩 고른다.
// 축척 때문일 수 있는 것(문·창 폭, 벽 두께가 너무 크거나 작음)은 값 하나를 고치기보다 "건물 가로 길이로 맞추기"가 맞아 제안하지 않는다.
import type { Opening, Plan, Wall } from "./api";
import type { Check } from "./checks";
import type { Finding } from "./rules";
import { patchOpening, patchWall, removeElement, type Draft } from "./draft";
import { DEFAULTS, wallLength } from "./plan";

export type Fix = {
  key: string; // 같은 제안을 두 번 담지 않게(점검 code + 요소)
  label: string; // "위치를 벽 안으로(1,250 mm)"
  sure: boolean;
  apply: (d: Draft) => Draft;
};

const mm = (v: number) => `${Math.round(v).toLocaleString("ko-KR")} mm`;
const MARGIN = 50; // 문·창을 벽 끝에서 띄우는 여유(mm)

/** 벽 길이 안에 들어가게 위치(가운데)·폭을 맞춘다. 같은 벽의 다른 문·창과 겹치지 않는 가장 가까운 자리를 찾는다 */
export function fitOnWall(o: Opening, w: Wall, others: Opening[], width = o.width): { position: number; width: number } | null {
  const L = wallLength(w);
  const wd = Math.min(width, Math.max(0, L - MARGIN * 2));
  if (wd < 300) return null; // 벽이 너무 짧아 들어갈 자리가 없다
  const lo = wd / 2 + MARGIN, hi = L - wd / 2 - MARGIN;
  const taken = others.filter((x) => x.id !== o.id && x.wall_id === w.id).map((x) => [x.position - x.width / 2 - MARGIN, x.position + x.width / 2 + MARGIN] as const);
  const free = (p: number) => taken.every(([a, b]) => p + wd / 2 <= a || p - wd / 2 >= b);
  const start = Math.min(hi, Math.max(lo, o.position));
  if (free(start)) return { position: start, width: wd };
  // 가까운 쪽부터 10mm씩 찾는다
  for (let step = 10; step <= L; step += 10)
    for (const p of [start - step, start + step]) if (p >= lo && p <= hi && free(p)) return { position: p, width: wd };
  return null;
}

/** 점검(인식 오류)에 대한 제안. 없으면 null */
export function fixForCheck(c: Check, plan: Plan): Fix | null {
  const wall = (id: string) => plan.walls.find((w) => w.id === id);
  const op = (id: string) => plan.openings.find((o) => o.id === id);
  const key = `${c.code}:${c.id}`;
  switch (c.code) {
    case "opening_outside": {
      const o = op(c.id), w = o && wall(o.wall_id);
      if (!o || !w) return null;
      const f = fitOnWall(o, w, plan.openings);
      if (!f) return null;
      const label = f.width < o.width ? `벽 안으로 옮기고 폭을 ${mm(f.width)}로` : `위치를 벽 안으로(${mm(f.position)})`;
      return { key, label, sure: true, apply: (d) => patchOpening(d, o.id, f.width < o.width ? { position: Math.round(f.position), width: Math.round(f.width) } : { position: Math.round(f.position) }) };
    }
    case "opening_too_tall": {
      const o = op(c.id), w = o && wall(o.wall_id);
      if (!o || !w) return null;
      const h = Math.round(w.height - o.sill_height);
      if (h >= 300) return { key, label: `높이를 ${mm(h)}로(벽 높이에 맞춤)`, sure: true, apply: (d) => patchOpening(d, o.id, { height: h }) };
      const sill = Math.max(0, Math.round(w.height - o.height));
      return { key, label: `창대 높이를 ${mm(sill)}로`, sure: true, apply: (d) => patchOpening(d, o.id, { sill_height: sill }) };
    }
    case "door_sill": {
      const o = op(c.id);
      if (!o) return null;
      return { key, label: "창대 높이 0(바닥에 붙임)", sure: true, apply: (d) => patchOpening(d, o.id, { sill_height: 0 }) };
    }
    case "wall_height": {
      const w = wall(c.id);
      if (!w) return null;
      return { key, label: `높이를 기본값 ${mm(DEFAULTS.wall_height)}로`, sure: true, apply: (d) => patchWall(d, w.id, { height: DEFAULTS.wall_height }) };
    }
    case "opening_overlap": {
      // 같은 자리에 둘 — 신뢰도가 낮은 쪽을 지운다(같으면 나중 번호)
      const o = op(c.id);
      if (!o) return null;
      const other = plan.openings.find((x) => x.id !== o.id && x.wall_id === o.wall_id && Math.abs(x.position - o.position) < (x.width + o.width) / 2 - 1);
      if (!other) return null;
      const conf = (x: Opening) => x.confidence ?? 1;
      const drop = conf(o) < conf(other) || (conf(o) === conf(other) && o.id > other.id) ? o : other;
      return { key: `overlap:${[o.id, other.id].sort().join("+")}`, label: `${drop.id} 지우기(신뢰도가 더 낮은 쪽)`, sure: false, apply: (d) => removeElement(plan, d, drop.id) };
    }
    case "opening_no_wall":
      return { key, label: `${c.id} 지우기(붙은 벽이 없음)`, sure: false, apply: (d) => removeElement(plan, d, c.id) };
    case "wall_duplicate":
      return { key, label: `${c.id} 지우기(겹친 짧은 벽)`, sure: false, apply: (d) => removeElement(plan, d, c.id) };
    case "wall_too_short":
    case "wall_detached":
      return { key, label: `${c.id} 지우기(벽이 아닌 것으로 보임)`, sure: false, apply: (d) => removeElement(plan, d, c.id) };
    default:
      return null; // 축척 문제일 수 있는 것·도면 전체 문제는 제안하지 않는다
  }
}

/** 위험 검토(이 층)에 대한 제안 — 문 폭·벽 두께·천장 높이. 계단은 건물 화면(stairFix) */
export function fixForRisk(f: Finding, plan: Plan): Fix | null {
  const key = `risk:${f.title}:${f.elementId}`;
  if (f.kind === "door") {
    const o = plan.openings.find((x) => x.id === f.elementId), w = o && plan.walls.find((x) => x.id === o.wall_id);
    if (!o || !w) return null;
    const need = w.kind === "exterior" ? 900 : 750; // rules.ts와 같은 기준
    const fit = fitOnWall(o, w, plan.openings, need);
    if (!fit || fit.width < need) return null; // 벽에 넓힐 자리가 없으면 제안하지 않는다
    return { key, label: `폭을 ${mm(need)}로 넓힘`, sure: true, apply: (d) => patchOpening(d, o.id, { width: need, position: Math.round(fit.position) }) };
  }
  if (f.kind === "wall") {
    const w = plan.walls.find((x) => x.id === f.elementId);
    if (!w) return null;
    const need = w.kind === "exterior" ? 150 : 90;
    return { key, label: `두께를 ${mm(need)}로`, sure: true, apply: (d) => patchWall(d, w.id, { thickness: need }) };
  }
  if (f.kind === "floor") {
    const low = plan.walls.filter((w) => w.height < 2100);
    if (!low.length) return null;
    return { key, label: `낮은 벽 ${low.length}개 높이를 ${mm(DEFAULTS.wall_height)}로`, sure: true,
      apply: (d) => low.reduce((x, w) => patchWall(x, w.id, { height: DEFAULTS.wall_height }), d) };
  }
  return null;
}

/** 계단 단높이 초과 → 기준을 넘지 않는 단 수(건물 화면, 계단은 서버가 아니라 화면에만 있다) */
export function stairStepsFor(heightMm: number, maxRiserMm: number) {
  return Math.max(2, Math.ceil(heightMm / maxRiserMm));
}
