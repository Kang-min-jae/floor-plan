// 올린 원본 도면 — 작업 ID마다 이 브라우저(IndexedDB)에 보관한다. 평면 위에 원본을 겹쳐 보기, 도면 나누기, 인식 중 미리보기에 쓴다.
//
// 왜 브라우저에: 백엔드에는 원본 그림을 돌려주는 API가 없다(files는 dxf·glb·json뿐). 올리는 순간 파일이 브라우저에 있으므로 여기 남긴다.
// 그래서 다른 기기에서 연 작업이나, 기록을 지운 작업에는 원본이 없다 — 그때는 사용자가 원본을 다시 고르면 된다.
// localStorage는 용량이 작아(보통 5MB) 그림을 못 담는다 → IndexedDB. 최근 SOURCE_MAX개만 남긴다(도면은 장당 수 MB).
// 실패해도(사생활 모드·용량 부족) 조용히 넘어간다: 원본 보관은 덤이고, 올리기·결과 보기는 계속된다.
//
// 로그인해서 올린 도면(API 0.4.0)은 서버가 원본을 보관한다 → 이 브라우저(IndexedDB)에는 남기지 않는다(같은 PC의 다른 사람에게 보이지 않게).
//   이 탭에서 방금 올린 것은 메모리(recent)에서, 그 밖에는 useSourceImage의 remote(서버의 원본 받기)로 가져온다.

import { useCallback, useEffect, useRef, useState } from "react";

const DB = "autobim";
const STORE = "sources";
export const SOURCE_MAX = 20;

type Row = { jobId: string; blob: Blob; name: string; at: number };

function open(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    if (typeof indexedDB === "undefined") return fail(new Error("no indexedDB"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "jobId" }).createIndex("at", "at");
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((ok, fail) => {
      const t = db.transaction(STORE, mode);
      const req = run(t.objectStore(STORE));
      t.oncomplete = () => ok(req ? req.result : undefined);
      t.onerror = () => fail(t.error);
      t.onabort = () => fail(t.error);
    });
  } finally {
    db.close();
  }
}

/** 원본을 남긴다. 오래된 것부터 지워 SOURCE_MAX개만 둔다 */
export async function saveSource(jobId: string, file: Blob, name: string): Promise<void> {
  try {
    await tx("readwrite", (s) => s.put({ jobId, blob: file, name, at: Date.now() } satisfies Row));
    const keys = (await tx<IDBValidKey[]>("readonly", (s) => s.index("at").getAllKeys())) ?? []; // 오래된 것부터
    const extra = keys.slice(0, Math.max(0, keys.length - SOURCE_MAX));
    if (extra.length) await tx("readwrite", (s) => { extra.forEach((k) => s.delete(k)); });
  } catch {
    // 원본 보관 실패는 무시 — 겹쳐 보기에서 "원본 다시 고르기"로 채울 수 있다
  }
}

const recent = new Map<string, File>(); // 이 탭에서 방금 올린 로그인 작업의 원본 — 새로 고치면 사라진다
export const rememberSource = (jobId: string, file: File) => { recent.set(jobId, file); };

/** 원본 파일. 없으면 null */
export async function loadSource(jobId: string): Promise<File | null> {
  const r = recent.get(jobId);
  if (r) return r;
  try {
    const row = await tx<Row | undefined>("readonly", (s) => s.get(jobId));
    return row ? new File([row.blob], row.name, { type: row.blob.type }) : null;
  } catch {
    return null;
  }
}

export async function deleteSource(jobId: string): Promise<void> {
  try {
    await tx("readwrite", (s) => s.delete(jobId));
  } catch {
    // 없거나 막혀 있으면 지울 것도 없다
  }
}

export async function clearSources(): Promise<void> {
  try {
    await tx("readwrite", (s) => s.clear());
  } catch {
    // 위와 같다
  }
}

export type SourceImage = { url: string; width: number; height: number; name: string };

/** 그림 파일 → 화면에 쓸 주소와 실제 픽셀 크기. 브라우저가 EXIF 회전을 적용한 크기다(백엔드도 회전을 적용한 뒤 인식한다) */
function decode(file: File): Promise<SourceImage> {
  return new Promise((ok, fail) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => ok({ url, width: img.naturalWidth, height: img.naturalHeight, name: file.name });
    img.onerror = () => { URL.revokeObjectURL(url); fail(new Error("decode_failed")); };
    img.src = url;
  });
}

/**
 * 작업의 원본 그림. 없으면 null(다른 기기에서 올렸거나 기록을 지움) — pick(file)로 다시 넣을 수 있고, 넣은 것은 보관한다.
 * undefined = 찾는 중.
 * remote: 이 브라우저에 없을 때 서버에서 받는 법(로그인 작업). 있으면 pick한 것도 이 브라우저에 보관하지 않는다.
 */
export function useSourceImage(jobId: string, enabled = true, remote?: () => Promise<File>) {
  const remoteRef = useRef(remote);
  remoteRef.current = remote;
  const [img, setImg] = useState<SourceImage | null | undefined>(undefined);
  const shown = useRef<string | null>(null); // 지금 화면에 쓰는 주소 — 바뀌거나 화면을 떠나면 놓아준다
  const show = useCallback((v: SourceImage | null) => {
    if (shown.current && shown.current !== v?.url) URL.revokeObjectURL(shown.current);
    shown.current = v?.url ?? null;
    setImg(v);
  }, []);
  useEffect(() => {
    if (!enabled) { show(null); return; }
    let alive = true;
    setImg(undefined);
    loadSource(jobId)
      .then((f) => f ?? (remoteRef.current ? remoteRef.current().catch(() => null) : null))
      .then((f) => (f ? decode(f) : null))
      .then((v) => { if (alive) show(v); else if (v) URL.revokeObjectURL(v.url); })
      .catch(() => alive && show(null));
    return () => { alive = false; };
  }, [jobId, enabled, show]);
  useEffect(() => () => { if (shown.current) URL.revokeObjectURL(shown.current); }, []);

  const pick = useCallback(async (file: File) => {
    const v = await decode(file); // 그림이 아니면 여기서 실패 → 부르는 쪽이 알린다
    if (remoteRef.current) rememberSource(jobId, file);
    else await saveSource(jobId, file, file.name);
    show(v);
  }, [jobId, show]);

  return { img, pick };
}
