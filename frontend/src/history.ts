// 내 기록 — 내가 올린 도면(작업) 목록. 기록을 읽고 쓰는 일은 모두 이 파일 하나를 거친다.
//
// 지금: 로그인이 없어서 이 브라우저(localStorage)에만 저장한다. 다른 기기·다른 브라우저에서는 보이지 않는다.
// 나중: 백엔드가 로그인과 "내 작업 목록" API를 주면 `historyStore`를 서버 구현으로 바꾼다.
//       화면(HistoryPage)과 올리기 코드는 HistorySource만 보므로 그대로 둔다. 그래서 일부러 비동기(Promise)로 맞춰 두었다.
//
// 저장하는 것: 작업 ID · 파일 이름 · 올린 시각(UTC) · 나눈 도면이면 원본 이름. 원본 그림은 sourceImages.ts(IndexedDB)가 따로 둔다.
// ⚠ 작업 ID는 그 결과를 여는 열쇠다(주소만 알면 열린다). 같은 브라우저를 쓰는 사람은 기록을 볼 수 있다.
// 규칙을 바꾸면 scripts/test-units.mjs의 기록 테스트도 함께 고친다.
import { useCallback, useEffect, useState } from "react";
import { createJob, type Job } from "./api";
import { clearSources, deleteSource, saveSource } from "./sourceImages";

export type HistoryItem = {
  jobId: string;
  filename: string;
  at: string; // 올린 시각, ISO 8601 UTC — 보여 줄 때 Asia/Seoul로 바꾼다
  sheet?: string; // 한 장을 나눠 올렸으면 원본 도면 이름
};

export interface HistorySource {
  list(): Promise<HistoryItem[]>; // 최근 것부터
  add(item: HistoryItem): Promise<void>;
  remove(jobId: string): Promise<void>;
  clear(): Promise<void>;
}

export const HISTORY_KEY = "autobim.history.v1";
/** 브라우저에 남길 최대 개수 — 목록을 열 때 작업마다 상태를 한 번씩 묻기 때문에 너무 많이 두지 않는다 */
export const HISTORY_MAX = 50;

const JOB_ID = /^[0-9a-f]{32}$/;

// ─── 순수 함수 (테스트하기 쉽게 저장소와 나눴다) ─────────────────────────────

/** 저장된 글을 읽는다. 누구나 고칠 수 있는 값이라 모양이 맞는 것만 남기고, 깨져 있으면 빈 목록 */
export function parseHistory(raw: string | null): HistoryItem[] {
  if (!raw) return [];
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const out: HistoryItem[] = [];
  const seen = new Set<string>();
  for (const x of v as Partial<HistoryItem>[]) {
    if (!x || typeof x.jobId !== "string" || !JOB_ID.test(x.jobId) || seen.has(x.jobId)) continue;
    if (typeof x.at !== "string" || Number.isNaN(Date.parse(x.at))) continue;
    seen.add(x.jobId);
    out.push({
      jobId: x.jobId,
      filename: typeof x.filename === "string" && x.filename ? x.filename.slice(0, 200) : "도면",
      at: x.at,
      ...(typeof x.sheet === "string" && x.sheet ? { sheet: x.sheet.slice(0, 200) } : {}),
    });
    if (out.length >= HISTORY_MAX) break;
  }
  return out;
}

/** 맨 앞에 넣는다. 같은 작업이 있으면 앞으로 옮기고, 최대 개수를 넘으면 오래된 것부터 뺀다 */
export function addItem(list: HistoryItem[], item: HistoryItem, max = HISTORY_MAX): HistoryItem[] {
  return [item, ...list.filter((x) => x.jobId !== item.jobId)].slice(0, max);
}

// ─── 이 브라우저에 저장 (localStorage) ─────────────────────────────────────

const CHANGED = "autobim:history"; // 같은 탭 안에서 화면에 알리는 이벤트(다른 탭은 storage 이벤트)

function read(): HistoryItem[] {
  try {
    return parseHistory(localStorage.getItem(HISTORY_KEY));
  } catch {
    return []; // 저장소를 막아 둔 브라우저(사생활 모드 등)
  }
}
function write(list: HistoryItem[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    // 저장소가 꽉 찼거나 막혀 있으면 기록만 못 남긴다 — 올리기 자체는 계속된다
  }
  window.dispatchEvent(new Event(CHANGED));
}

export const localHistory: HistorySource = {
  list: async () => read(),
  add: async (item) => write(addItem(read(), item)),
  // 기록을 지우면 이 브라우저에 남긴 원본 그림(sourceImages)도 함께 지운다
  remove: async (jobId) => { write(read().filter((x) => x.jobId !== jobId)); await deleteSource(jobId); },
  clear: async () => { write([]); await clearSources(); },
};

/** 지금 쓰는 기록 저장소. 로그인 API가 생기면 여기만 서버 구현으로 바꾼다 */
export const historyStore: HistorySource = localHistory;

// ─── 쓰는 쪽 ──────────────────────────────────────────────────────────────

/** 도면을 올리고(작업 생성) 내 기록에 남긴다. 올리는 곳(첫 화면·도면 나누기·위층 추가)은 모두 이것을 부른다 */
export async function createJobRemembered(file: File, opts: { sheet?: string } = {}): Promise<Job> {
  const job = await createJob(file);
  if (job.input.type === "image") await saveSource(job.id, file, file.name); // 겹쳐 보기·도면 나누기용 원본
  await historyStore.add({ jobId: job.id, filename: job.input.filename || file.name, at: job.created_at || new Date().toISOString(), ...opts });
  return job;
}

/** 기록 목록 + 다시 읽기. 다른 탭에서 바뀌어도 따라간다 */
export function useHistory() {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const reload = useCallback(() => {
    historyStore.list().then(setItems, () => setItems([]));
  }, []);
  useEffect(() => {
    reload();
    const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === HISTORY_KEY) reload(); };
    window.addEventListener(CHANGED, reload);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CHANGED, reload);
      window.removeEventListener("storage", onStorage);
    };
  }, [reload]);
  return { items, reload };
}

/** 올린 시각을 한국 시간으로: "11월 30일 (일) 오후 3:05" */
const fmt = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit" });
export const historyTime = (iso: string) => fmt.format(new Date(iso));
