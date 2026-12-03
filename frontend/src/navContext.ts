// 화면 사이 오가기 — 건물 화면에서 "이 층 벽·문·창 고치기"로 작업 화면에 가면, 작업 화면이 "← 건물로 돌아가기"를 보여 줄 수 있게
// 돌아갈 주소와 건물 용도를 이 탭(sessionStorage)에 잠깐 남긴다. 작업 화면의 위험 검토도 같은 용도로 본다.
// 왜: 전에는 건물 화면에서 작업 화면으로 가면 돌아올 길이 브라우저 뒤로 가기뿐이었고, 작업 화면의 "건물로 보기"는
// 이 층 하나짜리 새 건물을 만들어 원래 건물(여러 층·계단)을 잃었다(2026-12-03).
import type { UseKey } from "./building";
import { USE_LABEL } from "./building";

const RETURN_KEY = "autobim.returnTo";
const USE_KEY = "autobim.useByJob";

type Return = { jobIds: string[]; hash: string; use: UseKey };

const isUse = (u: unknown): u is UseKey => typeof u === "string" && Object.prototype.hasOwnProperty.call(USE_LABEL, u);

/** 건물 화면 → 작업 화면으로 갈 때 부른다. jobIds = 그 건물의 층 작업들(어느 층으로 가도 돌아올 수 있게) */
export function rememberReturn(r: Return) {
  try {
    sessionStorage.setItem(RETURN_KEY, JSON.stringify(r));
  } catch {
    // 저장소가 막혀 있으면 돌아가기 버튼만 안 보인다
  }
}

/** 이 작업이 들어 있는 건물에서 왔으면 돌아갈 곳. 주소 모양을 확인한다(누구나 고칠 수 있는 값) */
export function returnFor(jobId: string): Return | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(RETURN_KEY) ?? "null") as Partial<Return> | null;
    if (!v || !Array.isArray(v.jobIds) || !v.jobIds.includes(jobId)) return null;
    if (typeof v.hash !== "string" || !/^#(b|s)=[A-Za-z0-9_-]+$/.test(v.hash) || !isUse(v.use)) return null;
    return { jobIds: v.jobIds, hash: v.hash, use: v.use };
  } catch {
    return null;
  }
}

/** 작업 화면에서 고른 건물 용도(작업마다) — 다음에 열어도 같은 용도로 위험 검토 */
export function useFor(jobId: string): UseKey | null {
  try {
    const m = JSON.parse(localStorage.getItem(USE_KEY) ?? "{}") as Record<string, unknown>;
    return isUse(m[jobId]) ? m[jobId] : null;
  } catch {
    return null;
  }
}
export function saveUse(jobId: string, use: UseKey) {
  try {
    const m = JSON.parse(localStorage.getItem(USE_KEY) ?? "{}") as Record<string, unknown>;
    const keys = Object.keys(m);
    if (keys.length > 100) delete m[keys[0]]; // 오래된 것부터 정리(작업 ID는 보관 기간 뒤 사라진다)
    m[jobId] = use;
    localStorage.setItem(USE_KEY, JSON.stringify(m));
  } catch {
    // 저장 못 해도 이번 화면에서는 고른 용도로 본다
  }
}
