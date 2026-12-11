// 백엔드(Auto-BIM/autobim-be) API — 서버와 주고받는 일은 모두 이 파일 하나를 거친다.
//
// 약속서(계약): autobim-be의 docs/api.md · docs/openapi.json
// 아래 타입은 그 약속서를 그대로 옮긴 것이다. 백엔드가 계약을 바꾸면 여기부터 고친다.
// (풀스택 플레이북 5장 "외부 시스템마다 모듈 하나" — 화면 코드는 fetch를 직접 부르지 않는다)
//
// API 0.4.0(로그인·내 도면): autobim-be docs/frontend-api-guide.md
// - 로그인은 선택이다. 토큰이 없으면 0.3.0과 똑같이 익명으로 동작한다(시연 흐름은 그대로).
// - 토큰이 있으면 모든 요청에 Authorization 헤더를 붙인다. 로그인해서 만든 작업은 결과 파일도 헤더가 있어야 받아진다(아래 "파일").

/** 개발 중에는 비워 둔다(Vite가 /api를 백엔드로 넘겨 줌). 배포하면 VITE_API_BASE=https://백엔드주소 */
export const API = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, "") ?? "";

// ─── 계약 타입 ────────────────────────────────────────────────────────────
// 길이는 모두 mm. 좌표는 CAD 축(x 오른쪽, y 위쪽).

export type Point = { x: number; y: number };
export type WallKind = "exterior" | "interior" | "unknown";
export type OpeningType = "door" | "window";

export type Wall = {
  id: string; // w1, w2, …
  start: Point; // 중심선 시작점
  end: Point; // 중심선 끝점
  thickness: number;
  height: number;
  kind: WallKind;
  confidence: number | null; // 사용자가 추가한 벽은 null
};

export type Opening = {
  id: string; // o1, o2, …
  type: OpeningType;
  wall_id: string; // 이 문·창이 뚫린 벽
  position: number; // 벽 시작점 → 개구부 "중심"까지 거리
  width: number;
  height: number;
  sill_height: number; // 바닥 → 개구부 아래. 문은 0
  confidence: number | null;
};

export type ReviewReason =
  | "low_confidence"
  | "scale_estimated"
  | "default_value_applied"
  | "unattached_opening"
  | "dimension_conflict"
  | "other";

export type ReviewItem = {
  element_id: string; // 벽·개구부 ID, 도면 전체 문제면 "plan"
  element_kind: "wall" | "opening" | "dimension" | "plan";
  reason: ReviewReason;
  message: string; // 백엔드가 쓴 설명(영어일 수 있음)
  confidence: number;
};

export type Scale = {
  source: "dimension" | "building_width" | "assumed_wall_thickness" | "user" | "source_units";
  estimated: boolean; // 측정이 아니라 추정이면 true
  mm_per_px: number | null;
};

/** 공간(실) — ⚠ 아직 계약에 없음. 프론트가 제안하는 모양(README "백엔드 팀에 전할 것").
 *  AI Hub 건축 도면 데이터의 "공간" 12종을 그대로 쓴다. 백엔드가 넣어 주면 화면이 자동으로 쓰고, 없으면 무시한다. */
export type SpaceType =
  | "living" | "bedroom" | "kitchen" | "entrance" | "balcony" | "bathroom"
  | "outdoor_unit" | "dressroom" | "multipurpose" | "elevator_hall" | "stair" | "elevator";
export type Space = {
  id: string; // r1, r2…
  type: SpaceType;
  polygon: Point[]; // 바깥 경계(mm, CAD 축)
  confidence: number | null;
};

export type Plan = {
  schema_version: string;
  units: "mm";
  source: { type: "image" | "dxf"; filename: string | null; width_px: number | null; height_px: number | null };
  scale: Scale;
  walls: Wall[];
  openings: Opening[];
  review_items: ReviewItem[];
  spaces?: Space[]; // 제안(계약 밖) — 있으면 실 이름·계단실 자동 계단에 쓴다
};

export type JobStatus = "queued" | "running" | "succeeded" | "failed";

export type Job = {
  id: string;
  status: JobStatus;
  revision: number; // 요청된 최신 리비전 (보충 입력마다 +1)
  result_revision: number | null; // 지금 plan·files가 속한 마지막 "성공" 리비전
  created_at: string;
  updated_at: string;
  input: { filename: string; type: "image" | "dxf"; content_type: string | null };
  plan: Plan | null;
  error: { code: string; message: string } | null;
  files: Partial<Record<FileKind, string>>; // 결과가 없으면 {}
  removed: { id: string; element_kind: "wall" | "opening"; revision: number; cascade_from: string | null }[];
  drawing_id?: string | null; // 0.4.0: 로그인해서 올렸으면 그 도면 ID(익명이면 null). 있으면 파일도 헤더가 있어야 받아진다
};

export type User = { id: number; username: string; name: string; created_at: string };

/** 로그인해서 올린 도면 원본. 사용자가 지울 때까지 남는다(작업과 달리 72시간 TTL 없음) */
export type Drawing = {
  id: string;
  filename: string;
  content_type: string | null;
  source_type: "image" | "dxf";
  size_bytes: number;
  sha256: string;
  created_at: string;
  latest_job_id: string | null; // 가장 최근 변환 작업 — 보관 기간이 지나 404일 수 있다(정상)
};

export type FileKind = "dxf" | "glb" | "json";

/** 보충 입력 — 모든 칸이 선택. 모델을 다시 돌리지 않고 Plan만 고쳐 다시 만든다. */
export type ScaleHint =
  | { mm_per_px: number }
  | { building_width_mm: number }
  | { reference: { wall_id: string; length_mm: number } };
export type WallPatch = { id: string; thickness?: number; height?: number; kind?: WallKind };
export type OpeningPatch = {
  id: string;
  type?: OpeningType;
  wall_id?: string;
  position?: number;
  width?: number;
  height?: number;
  sill_height?: number;
};
export type NewOpening = { type: OpeningType; wall_id: string; position: number; width?: number; height?: number; sill_height?: number };
export type NewWall = { start: Point; end: Point; kind?: WallKind; thickness?: number; height?: number };

export type SupplementRequest = {
  scale?: ScaleHint;
  walls?: WallPatch[];
  openings?: OpeningPatch[];
  remove?: string[];
  add_walls?: NewWall[];
  add_openings?: NewOpening[];
  resolved?: string[];
};

// ─── 오류 ────────────────────────────────────────────────────────────────

/** 화면에 보여줄 한국어 메시지와 원래 코드를 함께 담는다 */
export class ApiError extends Error {
  constructor(public code: string, message: string, public status = 0) {
    super(message);
  }
}

// 백엔드 오류 코드 → 사용자에게 보여줄 말 (docs/api.md "오류 형식" 표)
const ERROR_TEXT: Record<string, string> = {
  network: "서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
  job_not_found: "작업을 찾을 수 없어요. 주소를 확인하거나 도면을 다시 올려 주세요.",
  job_busy: "아직 다시 만드는 중이에요. 끝난 뒤에 적용해 주세요.",
  no_plan: "인식 결과가 없어서 고칠 수 없어요. 다른 도면으로 다시 올려 주세요.",
  not_ready: "아직 결과 파일이 없어요.",
  unsupported_media_type: "평면도 이미지(PNG·JPG·BMP·TIFF·WEBP)나 DXF만 올릴 수 있어요.",
  file_too_large: "파일이 너무 커요. 더 작은 파일로 올려 주세요.",
  image_too_large: "그림이 너무 커요(가로 × 세로 픽셀 수). 해상도를 낮춰 올려 주세요.",
  unknown_element: "이미 지워졌거나 없는 요소예요. 화면을 새로 고친 뒤 다시 해 주세요.",
  invalid_supplement: "적용할 수 없는 값이에요. 숫자를 확인해 주세요.",
  // Job.error.code — 작업이 실패한 이유
  not_implemented: "DXF 변환은 아직 준비 중이에요. 지금은 평면도 이미지를 올려 주세요.",
  no_walls: "도면에서 벽을 찾지 못했어요. 더 선명한 평면도로 다시 올려 주세요.",
  scale_unresolvable: "도면의 실제 크기를 정하지 못했어요. 건물 가로 길이를 넣어 주세요.",
  internal_error: "서버에서 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.",
  // 로그인·내 도면 (0.4.0)
  not_authenticated: "로그인이 필요해요.",
  invalid_token: "로그인이 만료됐어요. 다시 로그인해 주세요.",
  invalid_credentials: "아이디 또는 비밀번호가 틀렸어요.",
  username_taken: "이미 쓰고 있는 아이디예요.",
  invalid_username: "아이디는 영문·숫자·_로 4–32자예요.",
  weak_password: "비밀번호는 8자 이상이에요.",
  invalid_name: "이름을 1–100자로 써 주세요.",
  invalid_input: "입력한 값을 확인해 주세요.",
  drawing_not_found: "도면을 찾을 수 없어요. 이미 지웠거나 다른 계정의 도면이에요.",
  auth_disabled: "지금 서버에서 로그인을 쓸 수 없어요. 로그인 없이 다시 해 주세요.",
};
export const errorText = (code: string, fallback?: string) => ERROR_TEXT[code] ?? fallback ?? "요청을 처리하지 못했어요.";

// ─── 로그인 토큰 ─────────────────────────────────────────────────────────
// 저장: 이 브라우저(localStorage) — 새 탭·새로 고침에도 로그인이 남게. 서버 토큰은 24시간 유효, refresh·로그아웃 API는 없다.
// ⚠ 같은 PC를 쓰는 사람은 로그아웃 전까지 이 계정으로 쓸 수 있다 → 로그인 화면에 "다 쓰면 로그아웃" 안내.
// 만료 1분 전부터는 없는 것으로 본다 — 올리는 도중에 만료돼 401이 나는 일을 줄인다.

export const AUTH_KEY = "autobim.auth.v1";
export const AUTH_CHANGED = "autobim:auth"; // 토큰이 바뀌면(로그인·로그아웃·만료) 화면에 알린다. detail = 바뀐 이유
export type AuthChange = "login" | "refresh" | "logout" | "expired" | "disabled";
export type StoredAuth = { token: string; exp: number; user: User }; // exp: 만료 시각(ms, UTC)

/** 저장된 글을 읽는다. 누구나 고칠 수 있는 값이라 모양이 맞는 것만, 만료(1분 전 포함)면 null */
export function parseStoredAuth(raw: string | null, now = Date.now()): StoredAuth | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<StoredAuth>;
    const u = v?.user as Partial<User> | undefined;
    if (typeof v?.token !== "string" || !v.token || typeof v.exp !== "number" || v.exp - 60_000 <= now) return null;
    if (!u || typeof u.id !== "number" || typeof u.username !== "string" || typeof u.name !== "string") return null;
    return { token: v.token, exp: v.exp, user: { id: u.id, username: u.username, name: u.name, created_at: String(u.created_at ?? "") } };
  } catch {
    return null;
  }
}

export function loadAuth(): StoredAuth | null {
  try {
    return parseStoredAuth(localStorage.getItem(AUTH_KEY));
  } catch {
    return null; // 저장소를 막아 둔 브라우저
  }
}

function saveAuth(a: StoredAuth | null, why: AuthChange) {
  try {
    if (a) localStorage.setItem(AUTH_KEY, JSON.stringify(a));
    else localStorage.removeItem(AUTH_KEY);
  } catch {
    // 저장하지 못하면 이 탭에서만 로그인된 것처럼 보이다가 새로 고치면 풀린다 — 아래 mem이 이 탭의 값
  }
  mem = a;
  window.dispatchEvent(new CustomEvent<AuthChange>(AUTH_CHANGED, { detail: why }));
}

let mem: StoredAuth | null = typeof window === "undefined" ? null : loadAuth();
/** 다른 탭에서 로그인·로그아웃하면(storage 이벤트) 이 탭의 값도 다시 읽는다 */
export const reloadAuth = () => (mem = loadAuth());

function token(): string | null {
  if (mem && mem.exp - 60_000 <= Date.now()) saveAuth(null, "expired");
  return mem?.token ?? null;
}
export const currentAuth = () => (token() ? mem : null);
export const forgetLogin = (why: AuthChange = "logout") => saveAuth(null, why);

// ─── 요청 ────────────────────────────────────────────────────────────────

/** 오류 응답 → ApiError. 앱 오류: { detail: { code, message } } / 형식 오류(422): { detail: [ … ] } */
export function errorFrom(status: number, body: unknown, code422 = "invalid_supplement"): ApiError {
  const d = (body as { detail?: unknown } | null)?.detail as { code?: unknown; message?: unknown } | undefined;
  const code = typeof d?.code === "string" ? d.code : status === 422 ? code422 : String(status);
  return new ApiError(code, errorText(code, typeof d?.message === "string" ? d.message : undefined), status);
}

/** 모든 요청이 지나는 곳: 토큰 붙이기 · 시간 제한 · 오류 해석 · 만료된 토큰 버리기 */
async function request(path: string, init: RequestInit = {}, timeoutMs = 60_000, code422?: string): Promise<Response> {
  // 가입·로그인 요청에는 예전 토큰을 붙이지 않는다(만료된 토큰 때문에 로그인이 실패하지 않게)
  const t = path === "/api/auth/login" || path === "/api/auth/signup" ? null : token();
  const headers = new Headers(init.headers);
  if (t) headers.set("Authorization", `Bearer ${t}`);
  let res: Response;
  try {
    res = await fetch(API + path, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new ApiError("network", errorText("network"));
  }
  if (res.ok) return res;
  const err = errorFrom(res.status, await res.json().catch(() => null), code422);
  // 토큰이 만료·무효면 버린다(익명으로 몰래 넘어가지 않는다 — 이 요청은 실패로 끝나고, 다음 요청부터 익명).
  // 서버 로그인이 꺼졌으면(503) 토큰을 버리고 로그인 화면을 숨긴다. 토큰을 보낸 요청에서만 — 익명 요청의 오류로 남의 로그인을 풀지 않게
  if (t && err.code === "invalid_token") saveAuth(null, "expired");
  if (t && err.code === "auth_disabled") saveAuth(null, "disabled");
  throw err;
}

async function call<T>(path: string, init?: RequestInit, timeoutMs?: number, code422?: string): Promise<T> {
  const res = await request(path, init, timeoutMs, code422);
  if (res.status === 204) return null as T;
  return (await res.json().catch(() => null)) as T;
}

// ─── 호출 ────────────────────────────────────────────────────────────────

/** 업로드 → 작업 생성 (202). 변환은 서버가 따로 진행하므로 getJob으로 상태를 확인한다. */
export function createJob(file: File) {
  const fd = new FormData();
  fd.append("file", file);
  return call<Job>("/api/jobs", { method: "POST", body: fd }, 120_000);
}

export const getJob = (id: string) => call<Job>(`/api/jobs/${encodeURIComponent(id)}`);

/** 보충 입력 → 다시 만들기 (202, revision +1) */
export const supplement = (id: string, req: SupplementRequest) =>
  call<Job>(`/api/jobs/${encodeURIComponent(id)}/supplement`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
  });

// ─── 로그인 · 내 도면 (0.4.0) ────────────────────────────────────────────

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** 가입은 토큰을 주지 않는다 → 이어서 login을 부른다 */
export const signup = (body: { username: string; password: string; name: string }) => call<User>("/api/auth/signup", json(body), 20_000, "invalid_input");

/** 로그인 → 토큰을 받고, 이름을 보여 주려고 /me까지 불러 함께 저장한다 */
export async function login(username: string, password: string): Promise<User> {
  const t = await call<{ access_token: string; expires_in: number }>("/api/auth/login", json({ username, password }), 20_000, "invalid_input");
  const res = await fetch(API + "/api/auth/me", { headers: { Authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res) throw new ApiError("network", errorText("network"));
  const body = await res.json().catch(() => null);
  if (!res.ok) throw errorFrom(res.status, body);
  const user = body as User;
  saveAuth({ token: t.access_token, exp: Date.now() + t.expires_in * 1000, user }, "login");
  return user;
}

/**
 * 시작할 때 한 번: 서버가 로그인을 쓰는지, 저장된 토큰이 아직 맞는지.
 * user = 로그인됨 · anon = 로그인 가능(토큰 없음·만료) · disabled = 서버에 로그인이 꺼짐(503) · unknown = 서버에 닿지 못함(저장된 값을 그대로 둔다)
 */
export async function checkAuth(): Promise<{ state: "user"; user: User } | { state: "anon" | "disabled" | "unknown" }> {
  try {
    const user = await call<User>("/api/auth/me", undefined, 15_000);
    if (mem) saveAuth({ ...mem, user }, "refresh"); // 이름이 바뀌었을 수 있다
    return { state: "user", user };
  } catch (e) {
    if (!(e instanceof ApiError)) return { state: "unknown" };
    if (e.code === "auth_disabled") return { state: "disabled" };
    if (e.status === 401) return { state: "anon" };
    return { state: "unknown" };
  }
}

export const listDrawings = () => call<Drawing[]>("/api/drawings");
export const deleteDrawing = (id: string) => call<null>(`/api/drawings/${encodeURIComponent(id)}`, { method: "DELETE" });
/** 보관된 원본으로 다시 변환(202). 고쳐 둔 내용(보충 입력)은 새 작업에 넘어가지 않는다 */
export const reconvertDrawing = (id: string) => call<Job>(`/api/drawings/${encodeURIComponent(id)}/jobs`, { method: "POST" }, 120_000);
/** 도면 원본 — 겹쳐 보기·도면 나누기에서 이 브라우저에 원본이 없을 때 */
export async function drawingFile(d: Pick<Drawing, "id" | "filename" | "content_type">): Promise<File> {
  const res = await request(`/api/drawings/${encodeURIComponent(d.id)}/file`, {}, 120_000);
  const blob = await res.blob();
  return new File([blob], d.filename, { type: d.content_type ?? blob.type });
}

// ─── 파일 ────────────────────────────────────────────────────────────────
// 익명 작업: 주소만으로 받는다(지금까지처럼 <a href>·GLTFLoader에 주소를 그대로).
// 로그인해서 만든 작업(drawing_id 있음): 헤더가 있어야 받아진다 — <a href>·<img>·로더 주소로는 404.
//   그래서 fetch로 받아 blob 주소를 만든다. 다른 출처에서는 Content-Disposition을 읽을 수 없으니 이름은 downloadName으로 정한다.

/** 결과 파일 주소. 같은 주소라도 리비전이 바뀌면 내용이 바뀌므로 ?r=로 캐시를 나눈다 */
export const fileUrl = (job: Job, kind: FileKind) => {
  const p = job.files[kind];
  return p ? `${API}${p}?r=${job.result_revision ?? 0}` : null;
};

/** 내려받을 때 쓸 파일 이름: 원래 이름 + 리비전 */
export const downloadName = (job: Job, kind: FileKind) =>
  `${job.input.filename.replace(/\.[^.]+$/, "") || "plan"}-r${job.result_revision ?? 0}.${kind}`;

/** 이 작업의 파일을 받으려면 헤더가 필요한가 */
export const fileNeedsAuth = (job: Job) => !!job.drawing_id;

/** 결과 파일을 헤더와 함께 받는다(로그인 작업) */
export async function fileBlob(job: Job, kind: FileKind): Promise<Blob> {
  const p = job.files[kind];
  if (!p) throw new ApiError("not_ready", errorText("not_ready"));
  const res = await request(`${p}?r=${job.result_revision ?? 0}`, {}, 120_000);
  return res.blob();
}

/** blob을 파일로 내려받게 한다 */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000); // 바로 지우면 일부 브라우저가 저장을 시작하기 전에 끊긴다
}

/**
 * 받기 링크에 붙일 속성. 익명 작업은 그대로 href, 로그인 작업은 누르면 fetch로 받는다(href는 남겨 둬 모양·접근성은 같다).
 * <a {...fileLink(job, "dxf", onError)}> 또는 <Button {...fileLink(…)}>
 */
export function fileLink(job: Job, kind: FileKind, onError?: (e: ApiError) => void) {
  const href = fileUrl(job, kind) ?? "";
  const download = downloadName(job, kind);
  if (!fileNeedsAuth(job)) return { href, download };
  return {
    href,
    download,
    onClick: (e: { preventDefault(): void }) => {
      e.preventDefault();
      fileBlob(job, kind).then(
        (b) => saveBlob(b, download),
        (err) => onError?.(err instanceof ApiError ? err : new ApiError("network", errorText("network"))),
      );
    },
  };
}

// 업로드 전에 브라우저에서 먼저 거르는 형식 (최종 판단은 서버)
export const ACCEPT = ".png,.jpg,.jpeg,.bmp,.tif,.tiff,.webp,.dxf";
export const MAX_UPLOAD_MB = 30; // 백엔드 limits.max_upload_mb 기본값과 같게(docs/api.md "업로드 제한", 413 file_too_large). 픽셀 수 상한(4천만)은 서버가 본다
