// 위험 검토 규칙 — 건물 용도에 따라 기준 수치가 바뀐다.
//
// 두 종류를 구분해서 보여 준다
//   law    = 법령에 수치가 있는 것 (조항을 함께 표시)
//   common = 법령 수치는 아니지만 실무에서 통상 쓰는 기준 (근거 설명을 함께 표시)
// ⚠ 참고용 검토다. 법률 자문이 아니며, 최신 법령 원문(국가법령정보센터)으로 다시 확인해야 한다.
//
// 근거(2026-12-03 다시 확인 — 조문 원문 사이트는 이 작업 환경에서 열리지 않아, 조문을 옮긴 여러 공개 자료로 대조했다):
//   · 주택건설기준 등에 관한 규정 제16조(계단): 공동으로 사용하는 계단 유효폭 120cm·단높이 18cm 이하·단너비 26cm 이상,
//     세대내계단 유효폭 75cm·단높이 20cm 이하·단너비 24cm 이상, 높이 2m를 넘는 계단(세대내계단 제외)은 2m 이내마다 계단참
//   · 건축법 시행령 제48조: 계단 기준(피난·방화규칙 제15조)은 연면적 200㎡를 넘는 건축물에 적용
//   · 피난·방화규칙 제15조: 높이 3m를 넘는 계단은 3m 이내마다 계단참(유효너비 120cm 이상), 학교·집회·판매시설 외의 건축물은
//     바로 위층부터 최상층까지 거실 바닥면적 합계 200㎡ 이상이면 유효너비 120cm, 그 밖의 계단 60cm. 일반 건축물의 단높이·단너비 수치는 없다(초등학교만)
//   · 피난·방화규칙 제16조: 거실의 반자높이 2.1m 이상(공장·창고 등 일부 용도 제외 — 주택·근린생활시설은 적용)
//   · 건축법 시행령 제51조③: 바닥에서 1.2m 이하 여닫는 창의 추락방지시설은 오피스텔 의무 — 여기 용도들에는 통상 기준으로만 본다
//   피난·방화규칙은 2026-10-06 개정이 있었다. 개정 내용이 위 수치에 닿는지는 원문으로 다시 확인할 것.
//   바닥면적은 층 도면의 바깥 범위(가로×세로)로 어림한다 — 실제 연면적·거실 면적보다 크게 나올 수 있다.
import type { Opening, Wall } from "./api";
import { SLAB_MM, stairDims, stairRiseTread, type FloorModel, type Stair, type UseKey } from "./building";
import { planBounds } from "./plan";

export type Level = "law" | "common";
export type Finding = {
  key: string; // `${층 번호}:${요소 ID}` — 3D·목록에서 같은 요소를 가리킨다
  floor: number;
  elementId: string; // w3 · o2 · s1 · floor
  kind: "wall" | "door" | "window" | "stair" | "floor";
  level: Level;
  title: string; // "계단 폭 부족"
  measured: string; // "0.9 m"
  standard: string; // "1.2 m 이상"
  why: string; // 왜 위험한지 — 커서를 올리면 보여 준다
  basis: string; // 근거
};

type StairStd = { width: number; riser: number; tread: number; landingEvery: number; level: Level; basis: string };

/** 용도별 계단 기준 표(화면 안내·자동 계단 단 수용 기본값). 실제 검사는 review가 연면적·계단 종류를 보고 정한다 */
export const STAIR_STD: Record<UseKey, StairStd> = {
  apartment: { width: 1200, riser: 180, tread: 260, landingEvery: 2000, level: "law", basis: "주택건설기준 등에 관한 규정 제16조 (공동으로 사용하는 계단)" },
  house: { width: 750, riser: 200, tread: 240, landingEvery: 3000, level: "common", basis: "통상 기준 — 주택건설기준 제16조 세대내계단 수치를 단독주택에 준용" },
  neighborhood: { width: 600, riser: 200, tread: 240, landingEvery: 3000, level: "law", basis: "피난·방화규칙 제15조 (연면적 200㎡ 초과 건축물) · 단높이·단너비는 통상 기준" },
  other: { width: 600, riser: 200, tread: 240, landingEvery: 3000, level: "law", basis: "피난·방화규칙 제15조 (연면적 200㎡ 초과 건축물) · 단높이·단너비는 통상 기준" },
};

/** 층 바닥면적(㎡) — 도면 바깥 범위로 어림 */
export const floorArea = (f: FloorModel) => { const b = planBounds(f.plan); return (b.w * b.h) / 1e6; };
/** 건축법 시행령 제48조 — 계단 기준이 법으로 적용되는 건물인가(연면적 200㎡ 초과) */
export const LEGAL_STAIR_AREA = 200;

const m = (mm: number) => `${(mm / 1000).toFixed(2)} m`;
const cm = (mm: number) => `${Math.round(mm / 10)} cm`;
const mmTxt = (v: number) => `${Math.round(v)} mm`;

export function review(floors: FloorModel[], use: UseKey): Finding[] {
  const out: Finding[] = [];
  const gross = floors.reduce((a, f) => a + floorArea(f), 0); // 연면적(어림)
  const legal = gross > LEGAL_STAIR_AREA; // 피난·방화규칙 제15조가 적용되는 크기인가(시행령 제48조)
  const gate = legal ? "" : ` — 연면적이 약 ${Math.round(gross)}㎡로 200㎡ 이하라 법 적용 대상은 아니에요(건축법 시행령 제48조). 참고로만 보세요`;
  const upperArea = (fi: number) => floors.slice(fi + 1).reduce((a, f) => a + floorArea(f), 0); // 바로 위층부터 최상층까지

  floors.forEach((f, fi) => {
    const p = f.plan;
    const walls = new Map(p.walls.map((w) => [w.id, w]));

    // ── 계단 ──
    f.stairs.forEach((s: Stair) => {
      const { width } = stairDims(s);
      const { riser, tread } = stairRiseTread(s, f.heightMm);
      const k = { key: `${fi}:${s.id}`, floor: fi, elementId: s.id, kind: "stair" as const };
      const why = {
        width: "폭이 좁으면 위급할 때 여러 사람이 동시에 피난하기 어렵고, 마주 지나가다 넘어질 수 있어요.",
        riser: `한 단이 높으면 오르내릴 때 발이 걸리거나 헛디뎌 넘어지기 쉬워요. 층고 ${m(f.heightMm)}를 ${s.steps}단으로 나눈 값이에요 — 단 수를 늘리면 줄어요.`,
        tread: "디딤판이 좁으면 발이 다 올라가지 않아 내려갈 때 미끄러지기 쉬워요. 계단 길이를 늘려야 해요.",
        landing: "쉬는 곳 없이 길게 이어진 계단은 떨어졌을 때 끝까지 굴러 크게 다칠 수 있어요. 중간에 평평한 계단참을 두어야 해요.",
      };

      if (use === "apartment") {
        // 공동주택: 주택건설기준 제16조 — 공용 계단과 세대 내 계단의 수치가 다르다
        const priv = s.kind === "private";
        const W = priv ? 750 : 1200, R = priv ? 200 : 180, Tr = priv ? 240 : 260;
        const basis = `주택건설기준 등에 관한 규정 제16조 (${priv ? "세대내계단" : "공동으로 사용하는 계단"})`;
        if (width < W) out.push({ ...k, level: "law", title: "계단 폭 부족", measured: m(width), standard: `${m(W)} 이상`, basis, why: why.width });
        if (riser > R) out.push({ ...k, level: "law", title: "계단 단높이 초과", measured: mmTxt(riser), standard: `${mmTxt(R)} 이하`, basis, why: why.riser });
        if (tread < Tr) out.push({ ...k, level: "law", title: "계단 단너비 부족", measured: mmTxt(tread), standard: `${mmTxt(Tr)} 이상`, basis, why: why.tread });
        if (!priv && f.heightMm > 2000)
          out.push({ ...k, level: "law", title: "계단참 필요", measured: `한 번에 ${m(f.heightMm)}`, standard: "2.00 m 이내마다 계단참(너비 1.2 m 이상)", basis: "주택건설기준 등에 관한 규정 제16조", why: why.landing });
        else if (priv && f.heightMm > 3000)
          out.push({ ...k, level: "common", title: "계단참 권장", measured: `한 번에 ${m(f.heightMm)}`, standard: "3.00 m 이내마다 계단참",
            basis: "통상 기준 — 세대내계단은 주택건설기준 제16조의 계단참 의무에서 제외. 피난·방화규칙 제15조의 3m 기준을 참고", why: why.landing });
        return;
      }

      // 단독주택·근린생활시설·기타: 피난·방화규칙 제15조(연면적 200㎡ 초과일 때 법). 위층 거실 합계 200㎡ 이상이면 1.2m, 아니면 0.6m
      const big = upperArea(fi) >= 200;
      const needW = big ? 1200 : 600;
      const wBasis = `피난·방화규칙 제15조 (${big ? "위층 거실 바닥면적 합계 200㎡ 이상 — 유효너비 120cm" : "그 밖의 계단 — 유효너비 60cm"})${gate}`;
      if (width < needW) out.push({ ...k, level: legal ? "law" : "common", title: "계단 폭 부족", measured: m(width), standard: `${m(needW)} 이상`, basis: wBasis, why: why.width });
      else if (use === "house" && width < 750)
        out.push({ ...k, level: "common", title: "계단 폭 좁음", measured: m(width), standard: "0.75 m 이상", basis: "통상 기준 — 주택건설기준 제16조 세대내계단 유효폭 75cm를 단독주택에 준용", why: why.width });
      const rtBasis = use === "house" ? "통상 기준 — 주택건설기준 제16조 세대내계단 수치를 단독주택에 준용" : "통상 기준 — 일반 건축물의 단높이·단너비는 법령 수치가 없다(학교만 있음)";
      if (riser > 200) out.push({ ...k, level: "common", title: "계단 단높이 초과", measured: mmTxt(riser), standard: "200 mm 이하", basis: rtBasis, why: why.riser });
      if (tread < 240) out.push({ ...k, level: "common", title: "계단 단너비 부족", measured: mmTxt(tread), standard: "240 mm 이상", basis: rtBasis, why: why.tread });
      if (f.heightMm > 3000)
        out.push({ ...k, level: legal ? "law" : "common", title: "계단참 필요", measured: `한 번에 ${m(f.heightMm)}`, standard: "3.00 m 이내마다 계단참(유효너비 1.2 m 이상)",
          basis: `피난·방화규칙 제15조${gate}`, why: why.landing });
    });

    // ── 반자높이 (거실 천장 높이) ──
    const minH = Math.min(...p.walls.map((w) => w.height), f.heightMm - SLAB_MM);
    if (p.walls.length && minH < 2100)
      out.push({ key: `${fi}:floor`, floor: fi, elementId: "floor", kind: "floor", level: "law", title: "천장 높이 부족",
        measured: m(minH), standard: "2.10 m 이상", basis: "피난·방화구조 규칙 제16조 (거실의 반자높이)",
        why: "천장이 낮으면 답답할 뿐 아니라 연기가 빨리 내려와 피난할 시간이 줄어요." });

    // ── 창: 2층 이상 바깥 창의 창대가 낮으면 추락 위험 ──
    if (fi >= 1)
      p.openings.filter((o) => o.type === "window").forEach((o: Opening) => {
        const w = walls.get(o.wall_id);
        if (w?.kind === "exterior" && o.sill_height < 900)
          out.push({ key: `${fi}:${o.id}`, floor: fi, elementId: o.id, kind: "window", level: "common", title: "창 추락 위험",
            measured: `창대 ${m(o.sill_height)}`, standard: "0.90 m 이상 또는 추락방지 난간",
            basis: "통상 기준 — 2층 이상 바깥 창은 창대를 높이거나 난간을 둔다. 법령 의무(바닥에서 1.2m 이하 여닫는 창 → 높이 1.2m 이상 난간 등)는 오피스텔에 있다(건축법 시행령 제51조③)",
            why: "창 아래가 낮으면 아이가 기대거나 올라섰다가 밖으로 떨어질 수 있어요." });
      });

    // ── 문 ──
    p.openings.filter((o) => o.type === "door").forEach((o) => {
      const w = walls.get(o.wall_id);
      const entrance = w?.kind === "exterior";
      const need = entrance ? 900 : 750;
      if (o.width < need)
        out.push({ key: `${fi}:${o.id}`, floor: fi, elementId: o.id, kind: "door", level: "common", title: entrance ? "출입문 폭 부족" : "문 폭 좁음",
          measured: cm(o.width), standard: `${cm(need)} 이상`, basis: "통상 기준 — 실내문 75cm, 출입문 90cm",
          why: entrance ? "출입문이 좁으면 피난할 때 병목이 생기고 들것·휠체어가 지나가기 어려워요." : "문이 좁으면 휠체어·보행 보조기가 지나가기 어렵고 가구도 들이기 힘들어요." });
    });

    // ── 벽 두께 ──
    p.walls.forEach((w: Wall) => {
      const need = w.kind === "exterior" ? 150 : 90;
      if (w.thickness < need)
        out.push({ key: `${fi}:${w.id}`, floor: fi, elementId: w.id, kind: "wall", level: "common",
          title: w.kind === "exterior" ? "외벽 두께 부족" : "벽 두께 부족", measured: mmTxt(w.thickness), standard: `${mmTxt(need)} 이상`,
          basis: "통상 기준 — 외벽 150mm·내벽 90mm (구조·단열·차음 검토 필요)",
          why: w.kind === "exterior" ? "외벽이 얇으면 구조적으로 약하고 단열·결로 문제가 생기기 쉬워요." : "벽이 얇으면 소리가 그대로 넘어가고, 선반·설비를 고정하기 어려워요." });
    });
  });
  return out;
}

export const LEVEL_LABEL: Record<Level, string> = { law: "법규", common: "통상 기준" };
