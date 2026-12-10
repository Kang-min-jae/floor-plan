// 로그인 상태 — 화면은 이 파일의 useAuth()만 본다. 토큰 저장·요청은 api.ts가 맡는다.
//
//   unknown ─(시작할 때 GET /api/auth/me)─▶ user     로그인됨(토큰이 맞음)
//                                         ├▶ anon     로그인할 수 있음(토큰 없음·만료)
//                                         ├▶ disabled 서버에 로그인이 꺼짐(503) → 로그인 메뉴를 숨기고 익명으로만
//                                         └▶ unknown  서버에 닿지 못함 → 저장된 값을 그대로 보여 준다
// 로그인은 선택이다. 무엇이 실패해도 익명으로 올리고 보는 흐름은 그대로 동작해야 한다(시연 경로).
import { useEffect, useSyncExternalStore } from "react";
import { AUTH_CHANGED, AUTH_KEY, checkAuth, currentAuth, forgetLogin, reloadAuth, type AuthChange, type User } from "./api";

export type AuthState =
  | { status: "user"; user: User }
  | { status: "anon" | "disabled" | "unknown"; user: null };

// 서버 확인 결과(로그인 가능 여부). 토큰이 있으면 그것이 우선한다
let server: "anon" | "disabled" | "unknown" = "unknown";
let snap: AuthState = compute();
let checked = false;
const subs = new Set<() => void>();

function compute(): AuthState {
  const a = currentAuth();
  if (a) return { status: "user", user: a.user };
  return { status: server, user: null };
}
function emit() {
  const next = compute();
  if (next.status !== snap.status || next.user?.id !== snap.user?.id || next.user?.name !== snap.user?.name) snap = next;
  subs.forEach((f) => f());
}

/** 마지막으로 바뀐 이유 — 만료돼서 풀렸으면 화면이 한 번 알려 준다 */
let lastChange: AuthChange | null = null;
export const takeAuthChange = () => { const c = lastChange; lastChange = null; return c; };

if (typeof window !== "undefined") {
  window.addEventListener(AUTH_CHANGED, (e) => {
    const why = (e as CustomEvent<AuthChange>).detail;
    if (why === "disabled") server = "disabled";
    else if (why === "expired" || why === "logout") server = server === "disabled" ? "disabled" : "anon";
    lastChange = why;
    emit();
  });
  // 다른 탭에서 로그인·로그아웃
  window.addEventListener("storage", (e) => {
    if (e.key !== null && e.key !== AUTH_KEY) return;
    reloadAuth();
    emit();
  });
}

function subscribe(f: () => void) {
  subs.add(f);
  return () => subs.delete(f);
}

/** 로그인 상태. 처음 쓰일 때 서버에 한 번 묻는다 */
export function useAuth(): AuthState {
  useEffect(() => {
    if (checked) return;
    checked = true;
    checkAuth().then((r) => {
      server = r.state === "user" ? "anon" : r.state;
      emit();
    });
  }, []);
  return useSyncExternalStore(subscribe, () => snap, () => snap);
}

export const logout = () => forgetLogin("logout");

// ─── 로그인·가입 폼 검사 — 서버 규칙(autobim-be app/auth)과 같게. 최종 판단은 서버 ───

export type LoginMode = "login" | "signup";
export type LoginField = "username" | "password" | "name";
type Field = LoginField;

const USERNAME = /^[A-Za-z0-9_]{4,32}$/;

/** 보내기 전 검사 — 칸마다 첫 번째 문제 하나 */
export function validateLogin(mode: LoginMode, v: Record<Field, string>): Partial<Record<Field, string>> {
  const e: Partial<Record<Field, string>> = {};
  if (!v.username) e.username = "아이디를 써 주세요.";
  else if (mode === "signup" && !USERNAME.test(v.username)) e.username = "영문·숫자·_로 4–32자예요.";
  if (!v.password) e.password = "비밀번호를 써 주세요.";
  else if (mode === "signup" && v.password.length < 8) e.password = "8자 이상이에요.";
  if (mode === "signup") {
    const n = v.name.trim();
    if (!n) e.name = "이름을 써 주세요.";
    else if (n.length > 100) e.name = "100자 이하로 써 주세요.";
  }
  return e;
}

