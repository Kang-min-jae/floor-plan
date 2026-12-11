// 작업 상태 따라가기(폴링) — 변환은 서버에서 따로 돌기 때문에, 끝날 때까지 주기적으로 물어본다.
//
//   queued ─▶ running ─▶ succeeded
//                    └─▶ failed
// 보충 입력을 보내면 다시 queued가 되고 revision이 1 오른다. 그동안에도 job.plan·files는
// "마지막 성공 결과"(result_revision)를 그대로 갖고 있어서, 화면은 이전 결과를 계속 보여줄 수 있다.
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, fileBlob, fileNeedsAuth, fileUrl, getJob, type FileKind, type Job } from "./api";

const busy = (j: Job | null) => j?.status === "queued" || j?.status === "running";

/** 잠깐 끊긴 것(연결 끊김·서버 5xx·요청 많음)이면 다시 묻는다. 작업이 없으면(404) 멈춘다 */
export const retryable = (e: ApiError) => e.code === "network" || e.status >= 500 || e.status === 408 || e.status === 429;

export function useJob(id: string | null) {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const tries = useRef(0);
  // 세대 번호: 다른 작업으로 넘어가거나 track()으로 새 응답을 받으면 1 올린다.
  // 그 전에 보낸 요청의 응답이 늦게 와도(세대가 다르면) 버린다 — 다른 작업·옛 상태가 화면을 덮지 않게
  const gen = useRef(0);

  const stop = () => window.clearTimeout(timer.current);

  const poll = useCallback(async (jobId: string, g: number) => {
    if (g !== gen.current) return;
    stop();
    try {
      const j = await getJob(jobId);
      if (g !== gen.current) return;
      setJob(j);
      setError(null);
      if (busy(j)) {
        // 처음엔 자주(0.8초), 오래 걸리면 덜 자주(최대 3초) — 서버 부담 줄이기
        tries.current += 1;
        timer.current = window.setTimeout(() => poll(jobId, g), Math.min(3000, 800 + tries.current * 100));
      } else {
        tries.current = 0;
      }
    } catch (e) {
      if (g !== gen.current) return;
      const err = e instanceof ApiError ? e : new ApiError("network", "서버에 연결하지 못했어요.");
      setError(err);
      if (retryable(err)) timer.current = window.setTimeout(() => poll(jobId, g), 3000);
    }
  }, []);

  useEffect(() => {
    const g = ++gen.current;
    setJob(null);
    setError(null);
    tries.current = 0;
    if (id) poll(id, g);
    return () => {
      gen.current++;
      stop();
    };
  }, [id, poll]);

  /** 업로드·보충 입력의 202 응답을 바로 반영하고 다시 따라가기 시작 */
  const track = useCallback(
    (j: Job) => {
      const g = ++gen.current; // 이 전에 보낸 요청의 응답은 버린다
      stop();
      setJob(j);
      tries.current = 0;
      if (busy(j)) timer.current = window.setTimeout(() => poll(j.id, g), 600);
    },
    [poll],
  );

  return { job, error, busy: busy(job), track, refresh: () => id && poll(id, gen.current) };
}

/**
 * 작업 여러 개의 상태를 한 번씩 불러오고, 아직 인식 중인 것은 끝날 때까지 따라간다(건물 층·나눈 도면·내 기록).
 * 값: 작업 / null(없음 — 지워졌거나 보관 기간이 지남, 404) / 아직 없음(불러오는 중).
 * 잠깐 끊긴 것(5xx·연결 끊김)이면 마지막 값을 두고 다시 묻는다. 서버가 계속 안 되면 10번에서 멈춘다(작업마다 3초 간격).
 */
export function useJobs(ids: string[]) {
  const [jobs, setJobs] = useState<Record<string, Job | null>>({});
  const key = ids.join(",");
  useEffect(() => {
    let stop = false;
    const timers: number[] = [];
    const load = async (id: string, n = 0, fails = 0) => {
      try {
        const j = await getJob(id);
        if (stop) return;
        setJobs((m) => ({ ...m, [id]: j }));
        if (busy(j)) timers.push(window.setTimeout(() => load(id, n + 1), Math.min(3000, 800 + n * 200)));
      } catch (e) {
        if (stop) return;
        if (e instanceof ApiError && retryable(e)) {
          if (fails < 10) timers.push(window.setTimeout(() => load(id, n + 1, fails + 1), 3000));
        } else setJobs((m) => ({ ...m, [id]: null }));
      }
    };
    ids.forEach((id) => load(id));
    return () => { stop = true; timers.forEach(clearTimeout); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return jobs;
}

/**
 * 결과 파일을 3D 뷰어 같은 "주소를 받는 곳"에 넘길 때. 익명 작업은 서버 주소 그대로,
 * 로그인 작업은 헤더를 붙여 받아 blob 주소로 바꾼다(GLTFLoader는 헤더 없이 주소를 부르므로 404가 난다).
 * url: 주소(받는 중이면 null) · error: 받지 못한 이유
 */
export function useFileUrl(job: Job, kind: FileKind) {
  const direct = !fileNeedsAuth(job);
  const plain = fileUrl(job, kind);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef<string | null>(null); // 지금 넘겨 준 blob 주소 — 새 것이 오면(또는 화면을 떠나면) 놓아준다
  const key = `${job.id}:${kind}:${job.result_revision ?? 0}`;
  useEffect(() => {
    if (direct || !plain) return;
    let alive = true;
    setError(null);
    fileBlob(job, kind).then(
      (b) => {
        if (!alive) return;
        // 새 리비전을 받을 때까지는 앞 리비전을 계속 보여 준다(뷰어가 빈 화면으로 깜빡이지 않게)
        if (shown.current) URL.revokeObjectURL(shown.current);
        shown.current = URL.createObjectURL(b);
        setUrl(shown.current);
      },
      (e: Error) => alive && setError(e.message),
    );
    return () => { alive = false; };
    // 같은 리비전이면 다시 받지 않는다(job 객체는 폴링마다 새로 온다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, direct, !!plain]);
  useEffect(() => () => { if (shown.current) URL.revokeObjectURL(shown.current); }, []);
  if (direct) return { url: plain, error: null };
  return { url, error };
}
