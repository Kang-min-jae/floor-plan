// Auto-BIM 프론트 — 화면은 세 가지: 올리기 → 인식 중 → 작업(확인·고치기·받기)
// 결정: preset=calm · mode=light · accent=먹빛 남색(한 가지 의미: 지금 고른 것) — SITE_REQUEST.md
//
// 어느 화면을 보여줄지는 "작업(job)의 상태"로만 정한다. 화면 상태를 따로 들고 있지 않으면
// 새로 고침하거나 주소(#job-…)를 공유해도 같은 화면이 나온다.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Button, EmptyState, SiteHeader, SpecList, Stepper, ToastProvider, cx, useToast } from "@design";
import { ACCEPT, AUTH_CHANGED, ApiError, MAX_UPLOAD_MB, drawingFile, errorText, type AuthChange } from "./api";
import { logout, useAuth } from "./auth";
import { LoginPage } from "./LoginPage";
import { createJobRemembered } from "./history";
import { loadSource } from "./sourceImages";
import { useJob } from "./useJob";
import { SAMPLE_FLOORS } from "./sampleBuilding";
import { MAX_PLANS, buildingFromHash, buildingHash, defaultFloorHeight, siteFromHash, siteHash, type Building, type Site } from "./building";
import { Workspace } from "./Workspace";
import { HowPage } from "./HowPage";
import { Recognizing } from "./Recognizing";
import { SheetSplitter } from "./SheetSplitter";
import { detectRegions, readImage, type Region } from "./sheet";

// 첫 화면의 3D 모형도 three.js를 쓰므로 나중에 불러온다
const BuildingView = lazy(() => import("./BuildingView").then((m) => ({ default: m.BuildingView })));
const BuildingPage = lazy(() => import("./BuildingPage").then((m) => ({ default: m.BuildingPage })));
const SitePage = lazy(() => import("./SitePage").then((m) => ({ default: m.SitePage })));
const HistoryPage = lazy(() => import("./HistoryPage").then((m) => ({ default: m.HistoryPage })));

// 방금 올린 원본 그림(작업 ID → 파일). 결과 화면에서 "도면 나누기"를 누르면 다시 고르지 않고 바로 나눌 수 있게 — 새로 고치면 사라진다
const uploaded = new Map<string, File>();

const STEPS = ["도면 올리기", "벽·문·창 인식", "확인·고치기·받기"];

// 주소 #job-<작업 ID> — 결과를 다시 열거나 팀원에게 보낼 수 있게
const jobFromHash = () => (location.hash.match(/^#job-([0-9a-f]{32})$/) ?? [])[1] ?? null;
// 메뉴 페이지 — 첫 화면에는 글을 거의 두지 않고, 설명은 메뉴에서 찾아가게 한다
type Page = "home" | "how" | "about" | "sample" | "history" | "login" | "signup";
const PAGES: Record<string, Page> = { "#how": "how", "#about": "about", "#sample": "sample", "#history": "history", "#login": "login", "#signup": "signup" };
const pageFromHash = (): Page => PAGES[location.hash] ?? "home";

export default function App() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}

function Shell() {
  const [jobId, setJobId] = useState<string | null>(jobFromHash);
  const [page, setPage] = useState<Page>(pageFromHash);
  const [building, setBuilding] = useState<Building | null>(buildingFromHash);
  const [site, setSite] = useState<Site | null>(siteFromHash);
  // 도면 나누기 창: ask = 올리기 전에 평면이 여러 개로 보여 띄운 것(찾은 평면을 모두 따로 올린다)
  const [split, setSplit] = useState<{ file: File; regions: Region[] | null; ask: boolean } | null>(null);
  const [splitBusy, setSplitBusy] = useState<string | null>(null);
  const [splitErr, setSplitErr] = useState<string>();
  const repick = useRef<HTMLInputElement>(null);
  const { job, error, busy, track } = useJob(jobId);
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string>();
  const auth = useAuth();
  const toast = useToast();
  // 로그인 화면으로 가기 전 주소 — 로그인하면 그리로 돌아간다
  const returnTo = useRef<string>("");

  // 로그인이 풀린 이유를 한 번 알린다(만료 · 서버에서 꺼짐). 로그아웃은 누른 곳에서 알린다
  useEffect(() => {
    const on = (e: Event) => {
      const why = (e as CustomEvent<AuthChange>).detail;
      if (why === "expired") toast({ message: "로그인이 만료됐어요. 다시 로그인해 주세요", action: { label: "로그인", onClick: () => { location.hash = "#login"; } } });
      if (why === "disabled") toast({ message: "지금 서버에서 로그인을 쓸 수 없어요. 로그인 없이 써 주세요" });
    };
    window.addEventListener(AUTH_CHANGED, on);
    return () => window.removeEventListener(AUTH_CHANGED, on);
  }, [toast]);

  useEffect(() => {
    let last = location.hash;
    const onHash = () => {
      const was = PAGES[last];
      if (was !== "login" && was !== "signup") returnTo.current = last;
      last = location.hash;
      setJobId(jobFromHash());
      setPage(pageFromHash());
      setBuilding(buildingFromHash());
      setSite(siteFromHash());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  /** 그대로 한 장 올리기 */
  const uploadWhole = useCallback(
    async (file: File) => {
      setUploading(true);
      try {
        const j = await createJobRemembered(file);
        uploaded.set(j.id, file);
        history.pushState(null, "", `#job-${j.id}`);
        setJobId(j.id);
        track(j);
        window.scrollTo({ top: 0 });
      } catch (e) {
        setUploadErr(e instanceof ApiError ? e.message : "올리지 못했어요. 다시 시도해 주세요.");
      } finally {
        setUploading(false);
      }
    },
    [track],
  );

  const onFile = useCallback(
    async (file: File) => {
      setUploadErr(undefined);
      // 브라우저에서 먼저 거른다 — 최종 판단은 서버(413·415)
      const ext = file.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
      if (!ACCEPT.split(",").includes(ext)) return setUploadErr(errorText("unsupported_media_type"));
      if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return setUploadErr(`파일이 너무 커요. ${MAX_UPLOAD_MB}MB 이하로 올려 주세요.`);
      // 한 장에 평면이 여러 개로 보이면 먼저 물어본다(나눠 올리기 / 그대로 올리기). 못 읽는 형식·하나뿐이면 바로 올린다
      const img = await readImage(file);
      const regions = img ? detectRegions(img, MAX_PLANS) : [];
      img?.close();
      if (regions.length >= 2) return setSplit({ file, regions, ask: true });
      uploadWhole(file);
    },
    [uploadWhole],
  );

  /** 평면마다 자른 그림을 차례로 올리고(서버는 한 번에 하나씩 인식한다), 건물 여러 개 화면으로 간다 */
  const uploadParts = async (parts: File[]) => {
    if (!split) return;
    setSplitErr(undefined);
    try {
      const ids: string[] = [];
      for (let i = 0; i < parts.length; i++) {
        setSplitBusy(`${i + 1} / ${parts.length} 올리는 중`);
        ids.push((await createJobRemembered(parts[i], { sheet: split.file.name })).id);
      }
      const sheet = split.file.name;
      setSplit(null);
      if (ids.length === 1) location.hash = `#job-${ids[0]}`;
      else location.hash = siteHash({ use: "apartment", sheet, stacks: ids.map((id) => [{ jobId: id, name: "1F", heightMm: 2900, stairs: [] }]) });
    } catch (e) {
      setSplitErr(e instanceof ApiError ? e.message : "올리지 못했어요. 다시 시도해 주세요.");
    } finally {
      setSplitBusy(null);
    }
  };

  const trySample = useCallback(async () => {
    const res = await fetch("/sample/plan.png").catch(() => null);
    if (!res?.ok) return setUploadErr("샘플 평면도를 불러오지 못했어요.");
    onFile(new File([await res.blob()], "sample-plan.png", { type: "image/png" }));
  }, [onFile]);

  const restart = () => {
    history.pushState(null, "", location.pathname);
    setJobId(null);
    setBuilding(null);
    setSite(null);
    setUploadErr(undefined);
  };

  // ─── 지금 보여줄 화면 ───
  let content;
  if (!jobId && site) {
    content = (
      <Suspense fallback={null}>
        <SitePage site={site} onChange={(s2) => { history.replaceState(null, "", siteHash(s2)); setSite(s2); }} />
      </Suspense>
    );
  } else if (!jobId && building) {
    content = (
      <Suspense fallback={null}>
        <BuildingPage building={building} onChange={(b) => { history.replaceState(null, "", buildingHash(b)); setBuilding(b); }} />
      </Suspense>
    );
  } else if (!jobId && page === "sample") {
    content = (
      <Suspense fallback={null}>
        <BuildingPage sample={SAMPLE_FLOORS} upload={{ onFile, busy: uploading, error: uploadErr }} />
      </Suspense>
    );
  } else if (!jobId && page === "history") {
    content = (
      <Suspense fallback={null}>
        <HistoryPage />
      </Suspense>
    );
  } else if (!jobId && (page === "login" || page === "signup")) {
    content = auth.status === "disabled" ? (
      <EmptyState kind="empty" className="pt-16" title="지금은 로그인을 쓸 수 없어요" description="서버에서 로그인이 꺼져 있어요. 로그인 없이도 올리기·고치기·.dxf 받기는 모두 돼요."
        action={<Button href="#">평면도 올리기</Button>} />
    ) : auth.status === "user" ? (
      <EmptyState kind="empty" className="pt-16" title={`${auth.user.name} 님으로 로그인돼 있어요`} description="올리는 도면은 내 도면에 남아요."
        action={<Button href="#history">내 도면 보기</Button>} />
    ) : (
      <LoginPage mode={page} onMode={(m) => { history.replaceState(null, "", `#${m}`); setPage(m); }}
        onDone={(name) => {
          toast({ message: `${name} 님, 로그인했어요. 이제 올리는 도면은 내 도면에 남아요`, tone: "success" });
          location.hash = returnTo.current || "#";
        }} />
    );
  } else if (!jobId && page === "how") {
    content = <HowPage />;
  } else if (!jobId && page === "about") {
    content = <AboutPage />;
  } else if (!jobId) {
    content = <UploadStage busy={uploading} error={uploadErr} onFile={onFile} onSample={trySample} saving={auth.status === "user"} />;
  } else if (error && !job) {
    content = (
      <EmptyState kind="error" className="pt-16" title="결과를 열 수 없어요" description={error.message}
        action={<Button onClick={restart}>도면 올리기</Button>} />
    );
  } else if (job && job.result_revision !== null) {
    content = (
      <Workspace key={job.id} job={job} busy={busy} track={track} onRestart={restart}
        onSplit={job.input.type === "image" ? async () => {
          // 원본 그림이 브라우저에 있으면 바로(방금 올림 → 메모리, 전에 올림 → 이 브라우저 보관함), 없으면(다른 기기에서 연 주소) 다시 고르게 한다
          // 로그인 작업은 브라우저에 원본을 남기지 않으므로 서버에서 받는다
          const f = uploaded.get(job.id) ?? (await loadSource(job.id))
            ?? (job.drawing_id ? await drawingFile({ id: job.drawing_id, filename: job.input.filename, content_type: job.input.content_type }).catch(() => null) : null);
          if (f) setSplit({ file: f, regions: null, ask: false });
          else repick.current?.click();
        } : undefined}
        onBuilding={() => {
          // 이 도면을 1층으로 하는 건물 — 위층은 건물 화면에서 추가
          const b: Building = { use: "apartment", floors: [{ jobId: job.id, name: "1F", heightMm: job.plan ? defaultFloorHeight(job.plan) : 2900, stairs: [] }] };
          location.hash = buildingHash(b);
        }} />
    );
  } else if (job?.status === "failed") {
    content = (
      <div className="pt-8">
        <Stepper steps={STEPS} current={1} className="mb-8" />
        <EmptyState kind="error" title="인식하지 못했어요" description={errorText(job.error?.code ?? "", job.error?.message)}
          action={<Button onClick={restart}>다른 도면 올리기</Button>} />
      </div>
    );
  } else {
    content = (
      <div className="pt-8">
        <Stepper steps={STEPS} current={1} className="mb-10" />
        <Recognizing jobId={jobId} job={job} />
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader
        brand={<a href="#" onClick={(e) => { e.preventDefault(); restart(); }} className="tracking-title">Auto-BIM</a>}
        items={[
          { label: "변환하기", href: "#", current: !jobId && !building && !site && page === "home" },
          { label: "샘플 건물", href: "#sample", current: !jobId && page === "sample" },
          { label: auth.status === "user" ? "내 도면" : "내 기록", href: "#history", current: !jobId && page === "history" },
          { label: "사용법", href: "#how", current: !jobId && page === "how" },
          { label: "소개", href: "#about", current: !jobId && page === "about" },
        ]}
        menuLabel="메뉴"
        navAlign="center"
        action={auth.status === "user" ? (
          <span className="flex items-center gap-3 text-body-sm">
            <span className="max-w-32 truncate text-ink-2" title={auth.user.username}>{auth.user.name}</span>
            <Button size="sm" variant="text" onClick={() => { logout(); restart(); toast({ message: "로그아웃했어요" }); }}>로그아웃</Button>
          </span>
        ) : auth.status !== "disabled" ? (
          <Button size="sm" variant="secondary" href="#login">로그인</Button>
        ) : undefined}
      />
      {/* 첫 화면은 무대가 화면 끝까지(container 밖), 나머지는 본문 폭 */}
      <main className={cx("flex-1", jobId || building || site || page !== "home" ? "container-page pb-24" : "")}>{content}</main>
      {/* 도면 나누기 — 닫혀 있어도 붙여 둔다(닫으면 누른 버튼으로 포커스가 돌아가게) */}
      <input ref={repick} type="file" accept=".png,.jpg,.jpeg,.bmp,.webp" className="sr-only" tabIndex={-1} aria-hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setSplit({ file: f, regions: null, ask: false }); }} />
      <SheetSplitter
        file={split?.file ?? null}
        suggested={split?.regions}
        busy={splitBusy !== null}
        progress={splitBusy ?? undefined}
        error={splitErr}
        onSplit={uploadParts}
        onClose={() => { if (!splitBusy) { setSplit(null); setSplitErr(undefined); } }}
      />
      <footer className="border-t border-line">
        <div className="container-page flex flex-wrap justify-between gap-2 py-6 text-label text-ink-3">
          <span>{auth.status === "user"
            ? "올린 도면은 내 계정에만 보여요. 다 쓰면 로그아웃해 주세요."
            : "로그인 없이 써요. 결과는 작업 주소를 아는 사람만 열 수 있어요."}</span>
          <span>
            Auto-BIM · 가천대 AI P-실무프로젝트 2분반 3조 ·{" "}
            {/* 함께 배포되는 글꼴(SIL OFL 1.1)·라이브러리(MIT) 라이선스 전문 — 빌드 때 scripts/licenses.mjs가 만든다 */}
            <a href={`${import.meta.env.BASE_URL}licenses/THIRD_PARTY_LICENSES.txt`} className="underline underline-offset-4 hover:text-ink">글꼴·라이브러리 라이선스</a>
          </span>
        </div>
      </footer>
    </div>
  );
}

/** 첫 화면 — 글은 거의 없이 가운데 3D 모형이 주인공. 할 수 있는 일은 "평면도 올리기" 하나. 설명은 메뉴(사용법·소개)로. */
function UploadStage({ busy, error, onFile, onSample, saving }: { busy: boolean; error?: string; onFile: (f: File) => void; onSample: () => void; saving?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  // 화면 어디에 끌어다 놓아도 받는다
  useEffect(() => {
    let depth = 0;
    const hasFile = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const enter = (e: DragEvent) => { if (hasFile(e)) { depth++; setOver(true); } };
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setOver(false); };
    const overFn = (e: DragEvent) => { if (hasFile(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFile(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const f = e.dataTransfer?.files?.[0];
      if (f) onFile(f);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", overFn);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", overFn);
      window.removeEventListener("drop", drop);
    };
  }, [onFile]);

  return (
    <section aria-label="평면도 올리기" className="h-stage stage-backdrop relative overflow-hidden">
      <h1 className="sr-only">Auto-BIM — 평면도를 올리면 벽·문·창이 나뉜 3D로</h1>
      {/* 3D는 화면 끝까지(층이 세워지고 펼쳐진다), 글·버튼은 본문 폭에 맞춘다 */}
      <Suspense fallback={null}>
        <BuildingView floors={SAMPLE_FLOORS} className="absolute inset-0" compactLabels fit={1.3} shiftY={0.08} />
      </Suspense>
      <div className="pointer-events-none absolute inset-0">
        <div className="container-page h-full">
          <div className="relative h-full">
            <div className="absolute top-8 left-0 hidden w-64 lg:block">
              <p className="micro-label text-ink-3">Sample · 3 floors</p>
              <p className="mt-2 font-display text-display leading-none tracking-display">샘플 주택</p>
              <SpecList
                dense
                className="mt-4 border-ink"
                items={[
                  { label: "층", value: "3", unit: "개" },
                  { label: "크기", value: "16 × 11", unit: "m" },
                  { label: "층고", value: "2.9", unit: "m" },
                  { label: "벽·문·창·계단", value: "따로" },
                ]}
              />
              <a href="#sample" className="pointer-events-auto mt-3 inline-block text-label text-ink-3 underline-offset-4 hover:text-ink hover:underline">샘플 건물 들여다보기 →</a>
            </div>
            {/* 오른쪽 아래: 조작 안내 한 줄 (patterns C형) — 글·버튼은 본문 폭에 맞춘다 */}
            <p className="absolute right-0 bottom-8 hidden text-label text-ink-3 lg:block">끌어서 돌리기 · 층을 눌러 들여다보기</p>
          </div>
        </div>
      </div>

      {/* 아래 가운데: 짧은 이름표 + 하는 일 하나 */}
      <div className="absolute bottom-8 left-1/2 flex w-full max-w-sm -translate-x-1/2 flex-col items-center gap-3 px-4 text-center">
        <p className="eyebrow">2D 평면도 → 벽·문·창이 나뉜 3D</p>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onFile(f);
          }}
        />
        {/* 2차 부품 평가: 첫 화면의 주 버튼은 기본 크기 — 모형보다 커 보이지 않게 */}
        <Button loading={busy} onClick={() => input.current?.click()}>평면도 올리기</Button>
        <p className="text-label text-ink-3">
          이미지·DXF를 끌어다 놓아도 돼요 ·{" "}
          <button type="button" onClick={onSample} className="underline underline-offset-4 hover:text-ink">샘플로 해 보기</button>
          {saving ? <><br />올린 도면은 내 도면에 남아요</> : null}
        </p>
        {error ? <p role="alert" className="text-body-sm text-danger">{error}</p> : null}
      </div>

      {/* 파일을 끌고 들어오면 무대 전체가 받는 자리가 된다 */}
      {over ? (
        <div className="pointer-events-none absolute inset-4 grid place-items-center border border-dashed border-ink bg-bg/70">
          <p className="font-display text-display-sm">놓으면 올라가요</p>
        </div>
      ) : null}
    </section>
  );
}

/** 메뉴: 소개 */
function AboutPage() {
  return (
    <div className="grid gap-12 pt-16 lg:grid-cols-12">
      <div className="lg:col-span-7">
        <p className="eyebrow mb-4">소개</p>
        <h1 className="text-display tracking-display font-display">도면 한 장에서 편집할 수 있는 3D 뼈대까지</h1>
        <div className="prose-reading mt-8 space-y-4 text-ink-2">
          <p>설계 초기에는 2D 평면도를 보고 캐드·스케치업에서 선을 따고 벽을 세우는 반복 작업이 필요해요. Auto-BIM은 이 일을 줄이기 위해 평면도에서 벽·문·창을 따로 인식해, 요소마다 편집할 수 있는 3D 모델을 만들어요.</p>
          <p>인식이 확실하지 않은 곳은 임의로 고치지 않아요. 확인이 필요한 요소와 크기 추정 여부를 보여 주고, 사용자가 확인하거나 고친 값으로 다시 만들어요.</p>
        </div>
      </div>
      <div className="lg:col-span-5">
        <SpecList
          items={[
            { label: "과제", value: "AI P-실무프로젝트 (캡스톤)", note: "2026.9 – 2026.12" },
            { label: "팀", value: "2분반 3조" },
            { label: "프론트", value: "강민재 · 임준형" },
            { label: "백엔드", value: "조예준 · 조항민" },
            { label: "인식 모델", value: "CubiCasa5K (비상업 라이선스)" },
          ]}
        />
      </div>
    </div>
  );
}
