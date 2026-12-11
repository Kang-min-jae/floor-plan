// 로그인 · 가입 (API 0.4.0). 로그인은 선택이다 — 하지 않아도 올리기·결과 보기·.dxf 받기는 모두 된다.
// 로그인하면 올린 도면 원본이 계정에 남아 다른 기기에서도 "내 도면"으로 열 수 있다.
//
// 입력 규칙은 서버(autobim-be app/auth)가 최종 판단한다. 여기서는 보내기 전에 같은 규칙으로 먼저 알려 줄 뿐이다:
//   아이디 영문·숫자·_ 4–32자(대소문자 구분 없음) · 비밀번호 8자 이상 · 이름 앞뒤 공백 뺀 1–100자
// 가입 응답에는 토큰이 없어서, 가입하면 같은 아이디·비밀번호로 바로 로그인까지 한다.
import { useState, type FormEvent } from "react";
import { Button, Segmented, TextField } from "@design";
import { ApiError, login, signup } from "./api";
import { validateLogin as validate, type LoginField as Field, type LoginMode } from "./auth";

// 서버 오류 코드 → 어느 칸에 보여 줄지. 칸이 없는 오류(연결·서버)는 폼 아래 한 줄
const FIELD_OF: Record<string, Field> = {
  username_taken: "username",
  invalid_username: "username",
  weak_password: "password",
  invalid_name: "name",
};

export type { LoginMode };

export function LoginPage({ mode, onMode, onDone }: { mode: LoginMode; onMode: (m: LoginMode) => void; onDone: (name: string) => void }) {
  const [v, setV] = useState<Record<Field, string>>({ username: "", password: "", name: "" });
  const [errs, setErrs] = useState<Partial<Record<Field, string>>>({});
  const [formErr, setFormErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = (k: Field) => (e: { target: { value: string } }) => {
    setV((o) => ({ ...o, [k]: e.target.value }));
    setErrs((o) => ({ ...o, [k]: undefined }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormErr(undefined);
    const found = validate(mode, v);
    setErrs(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      if (mode === "signup") await signup({ username: v.username, password: v.password, name: v.name.trim() });
      const user = await login(v.username, v.password);
      onDone(user.name);
    } catch (err) {
      const a = err instanceof ApiError ? err : new ApiError("network", "요청을 처리하지 못했어요.");
      const f = FIELD_OF[a.code];
      if (f) setErrs({ [f]: a.message });
      else setFormErr(a.message);
      setBusy(false);
    }
  };

  const switchMode = (m: LoginMode) => {
    setErrs({});
    setFormErr(undefined);
    onMode(m);
  };

  return (
    <div className="grid gap-12 pt-16 lg:grid-cols-12">
      <div className="min-w-0 lg:col-span-5">
        <p className="eyebrow mb-4">{mode === "login" ? "로그인" : "가입"}</p>
        <h1 className="font-display text-display tracking-display">{mode === "login" ? "내 도면을 이어서" : "계정 만들기"}</h1>
        <Segmented label="로그인 또는 가입" size="sm" className="mt-8" value={mode} onChange={switchMode}
          options={[{ value: "login", label: "로그인" }, { value: "signup", label: "가입" }]} />
        <form className="mt-8 grid gap-5" onSubmit={submit} noValidate>
          <TextField label="아이디" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
            value={v.username} onChange={set("username")} error={errs.username}
            hint={mode === "signup" ? "영문·숫자·_ 4–32자 · 대소문자는 구분하지 않아요" : undefined} />
          <TextField label="비밀번호" name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={v.password} onChange={set("password")} error={errs.password} hint={mode === "signup" ? "8자 이상" : undefined} />
          {mode === "signup" ? (
            <TextField label="이름" name="name" autoComplete="name" value={v.name} onChange={set("name")} error={errs.name} hint="화면 위에 보여요" />
          ) : null}
          {formErr ? <p role="alert" className="text-body-sm text-danger">{formErr}</p> : null}
          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" loading={busy}>{mode === "login" ? "로그인" : "가입하고 로그인"}</Button>
            <Button variant="text" href="#">로그인 없이 쓰기</Button>
          </div>
        </form>
      </div>

      <aside className="min-w-0 lg:col-span-4 lg:col-start-8 lg:pt-24">
        <div className="border-t border-ink pt-3 text-body-sm text-ink-2">
          <p>로그인하지 않아도 올리기·고치기·.dxf 받기는 모두 돼요.</p>
          <p className="mt-3">로그인하면 올린 도면 원본이 <b className="font-semibold text-ink">계정에 남아</b> 다른 기기에서도 "내 도면"으로 열 수 있어요. 3D·.dxf 결과는 72시간 뒤 지워지지만 원본에서 다시 만들 수 있어요.</p>
          <p className="mt-3">로그인은 이 브라우저에 24시간 남아요. 이메일 같은 개인정보는 받지 않아요.</p>
          <p className="mt-3 text-label text-ink-3">같은 PC를 쓰는 사람이 있으면 다 쓴 뒤 로그아웃해 주세요. 비밀번호를 잊으면 찾을 방법이 아직 없어요.</p>
        </div>
      </aside>
    </div>
  );
}
