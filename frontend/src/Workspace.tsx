// 작업 화면 — 인식 결과를 보고(3D·평면), 확인 필요 요소를 고치고, 적용해 다시 만들고, 파일을 받는다.
//
// 데이터 흐름 (한 방향):
//   job.plan (서버 결과) ─┬─▶ previewPlan(plan, draft) ─▶ 평면·속성 패널 (고칠 내용 미리보기)
//                        └─▶ 3D (서버가 만든 glb — 적용해야 바뀐다)
//   사용자가 고친 것 ─▶ draft ─(적용)─▶ POST /supplement ─▶ revision+1 ─▶ 폴링 ─▶ 새 job.plan·glb
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Checkbox, PanelSection, Segmented, Select, SpecList, StageBar, TextField, cx, useToast } from "@design";
import { ApiError, drawingFile, fileLink, supplement, type Job, type Plan } from "./api";
import { PlanView, type PlanOverlay } from "./PlanView";
import { useSourceImage } from "./sourceImages";
import { useFileUrl } from "./useJob";
import { Inspector } from "./Inspector";
import { StageNote } from "./StageNote";
import {
  OPENING_LABEL, REASON_LABEL, SCALE_LABEL, buildingWidthMm, elementName, findElement, mm, planBounds,
} from "./plan";
import { changeCount, changeList, emptyDraft, previewPlan, removedSet, toRequest, type Draft } from "./draft";
import { checkPlan, checksById, hasOtherPlans, type Check } from "./checks";
import { LEVEL_LABEL, review, type Finding } from "./rules";
import { USE_LABEL, defaultFloorHeight, type UseKey } from "./building";
import { returnFor, saveUse, useFor } from "./navContext";
import { fixForCheck, fixForRisk, type Fix } from "./fixes";
import { diffPlans, prevPlanRev, savePlanRev } from "./planHistory";
import { downloadPlanPng, printPlan } from "./exportPlan";

// three.js는 무거워서(약 600KB) 이 화면에서만 불러온다
const Viewer3D = lazy(() => import("./Viewer3D").then((m) => ({ default: m.Viewer3D })));

type Props = {
  job: Job; busy: boolean; track: (j: Job) => void; onRestart: () => void; onBuilding?: () => void;
  onSplit?: () => void; // 한 장에 평면이 여러 개일 때 — 나눠서 다시 올리기(SheetSplitter)
};
type KindFilter = "all" | "wall" | "door" | "window";

export function Workspace({ job, busy, track, onRestart, onBuilding, onSplit }: Props) {
  const plan = job.plan as Plan; // result_revision이 있으면 plan도 있다
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<"3d" | "plan">("3d");
  const [applyErr, setApplyErr] = useState<string>();
  const [sending, setSending] = useState(false);
  const [viewerErr, setViewerErr] = useState<string>();
  const [kind, setKind] = useState<KindFilter>("all");
  const multiPlans = !!onSplit && hasOtherPlans(plan); // 한 장에 평면이 여러 개(백엔드는 가장 큰 것만 변환)
  // 건물 화면에서 왔으면 돌아갈 곳(그 건물의 용도로 위험 검토도 본다)
  const back = useMemo(() => returnFor(job.id), [job.id]);
  const [use, setUseState] = useState<UseKey>(() => back?.use ?? useFor(job.id) ?? "apartment");
  const setUse = (u: UseKey) => { setUseState(u); saveUse(job.id, u); };
  // 원본 도면 겹쳐 보기(평면 보기). 원본은 이 브라우저에 보관한 것 — 없으면 다시 고르게 한다
  const imagePlan = plan.source.type === "image" && !!plan.source.width_px && !!plan.source.height_px && !!plan.scale.mm_per_px;
  // 로그인 작업이면 이 브라우저에 원본이 없을 때 서버에서 받는다
  const source = useSourceImage(job.id, imagePlan, job.drawing_id
    ? () => drawingFile({ id: job.drawing_id!, filename: job.input.filename, content_type: job.input.content_type })
    : undefined);
  const [overlayOn, setOverlayOn] = useState(true);
  const [overlayOpacity, setOverlayOpacity] = useState(0.5);
  const [pickErr, setPickErr] = useState<string>();
  const overlay: PlanOverlay | null =
    imagePlan && overlayOn && source.img
      ? { url: source.img.url, widthPx: plan.source.width_px!, heightPx: plan.source.height_px!, mmPerPx: plan.scale.mm_per_px!, opacity: overlayOpacity }
      : null;
  // 인식에 쓴 그림과 고른 원본의 가로세로 비가 다르면 정확히 겹치지 않는다(시험용 Fake 모델은 그림과 상관없는 크기로 인식한다)
  const overlayMismatch = !!(imagePlan && source.img &&
    Math.abs(source.img.width / source.img.height - plan.source.width_px! / plan.source.height_px!) > 0.02 * (plan.source.width_px! / plan.source.height_px!));

  const preview = useMemo(() => previewPlan(plan, draft), [plan, draft]);
  const removed = useMemo(() => removedSet(plan, draft), [plan, draft]);
  const reviewIds = useMemo(
    () => new Set(preview.review_items.map((r) => r.element_id).filter((id) => !draft.resolved.includes(id))),
    [preview, draft.resolved],
  );
  // 객체별 점검 — 고칠 내용이 반영된 Plan으로 계산해서, 값을 고치면 바로 사라진다(적용 전에도)
  // 지우기로 한 요소는 빼고 점검한다 — 남은 요소에 "o2와 겹침" 같은 오류가 남지 않게
  const checks = useMemo(
    () =>
      checkPlan({
        ...preview,
        walls: preview.walls.filter((w) => !removed.has(w.id)),
        openings: preview.openings.filter((o) => !removed.has(o.id) && !removed.has(o.wall_id)),
      }),
    [preview, removed],
  );
  const checkMap = useMemo(() => checksById(checks), [checks]);
  // 위험 검토 — 건물 화면과 같은 규칙(rules.ts)을 이 층 하나에. 고친 내용이 반영된 Plan으로 바로 다시 계산한다.
  // 계단·2층 이상 창은 층 쌓기 정보가 있어야 해서 건물 화면에서 본다
  const risks = useMemo(
    () => review([{ jobId: job.id, name: "1F", heightMm: defaultFloorHeight(preview), stairs: [], plan: preview, index: 0 }], use)
      .filter((f) => !removed.has(f.elementId))
      .sort((a, b) => (a.level === b.level ? 0 : a.level === "law" ? -1 : 1)),
    [job.id, preview, use, removed],
  );
  const issueIds = useMemo(() => new Set(checks.filter((c) => c.level === "error" && c.id !== "plan").map((c) => c.id)), [checks]);
  const changes = useMemo(() => changeList(plan, draft), [plan, draft]);
  const pending = changeCount(draft);
  const rebuilding = job.result_revision !== job.revision; // 다시 만드는 중이거나, 마지막 적용이 실패함

  // 새 결과가 오면: 사라진 요소를 고르고 있었다면 고르기 해제
  useEffect(() => {
    if (selected && !findElement(plan, selected)) setSelected(null);
  }, [plan, selected]);

  const apply = async () => {
    setApplyErr(undefined);
    setSending(true);
    try {
      // 바뀐 부분 표시용: 보내기 직전의 Plan을 이 브라우저에 남긴다(서버는 최신 리비전만 돌려준다)
      if (job.result_revision != null) savePlanRev(job.id, job.result_revision, plan);
      const next = await supplement(job.id, toRequest(draft));
      setDraft(emptyDraft()); // 서버가 받아들였으면(202) 초안은 비운다 — 이제 서버 기록에 쌓였다
      track(next);
      // 벽과 함께 지워진 문·창 알려 주기
      const cascade = next.removed.filter((r) => r.revision === next.revision && r.cascade_from);
      if (cascade.length) toast({ message: `${cascade.map((r) => r.id).join(", ")}도 벽과 함께 지워져요` });
    } catch (e) {
      setApplyErr(e instanceof ApiError ? e.message : "적용하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setSending(false);
    }
  };

  // ── 고치기 제안 ── 지금 보이는 Plan(고친 내용 반영)으로 계산해, 담으면 점검·위험이 바로 사라진다.
  // 서버로 바로 보내지 않고 "바뀔 내용"에만 담는다 — 평면에서 확인하고 되돌리거나 한 번에 적용한다
  const addFixes = (fixes: Fix[]) => {
    const seen = new Set<string>();
    const uniq = fixes.filter((f) => !seen.has(f.key) && seen.add(f.key));
    if (!uniq.length) return;
    setDraft(uniq.reduce((d, f) => f.apply(d), draft));
    setTab("plan"); // 바뀐 모습을 평면에서 바로 보이게
    toast({ message: uniq.length === 1 ? `바뀔 내용에 담았어요 — ${uniq[0].label}` : `고치기 ${uniq.length}개를 바뀔 내용에 담았어요. 평면에서 확인하고 적용해 주세요` });
  };
  const checkFix = (c: Check) => fixForCheck(c, preview);
  const riskFix = (f: Finding) => fixForRisk(f, preview);
  const sureCheckFixes = checks.map(checkFix).filter((f): f is Fix => !!f?.sure);
  const sureRiskFixes = risks.map(riskFix).filter((f): f is Fix => !!f?.sure);

  // ── 바뀐 부분 ── 앞 리비전(이 브라우저에 남긴 것)과 요소 ID로 비교
  const prev = useMemo(() => (job.result_revision ? prevPlanRev(job.id, job.result_revision) : null), [job.id, job.result_revision]);
  const diff = useMemo(() => (prev ? { ...diffPlans(prev.plan, plan), old: prev.plan } : null), [prev, plan]);
  const [diffOn, setDiffOn] = useState(true);
  const diffLines = useMemo(() => {
    if (!diff) return [];
    const name = (id: string) => elementName(findElement(plan, id), id);
    const oldName = (id: string) => elementName(findElement(diff.old, id), id);
    return [
      ...(diff.scale ? [`축척 ${diff.scale}`] : []),
      ...[...diff.changed].map(([id, ls]) => `${name(id)} — ${ls.join(" · ")}`),
      ...diff.added.map((id) => `${name(id)} — 새로 생김`),
      ...[...diff.removedWalls, ...diff.removedOpenings].map((x) => `${oldName(x.id)} — 지움`),
    ];
  }, [diff, plan]);
  const stageRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const exportDiff = async (how: "png" | "print") => {
    if (!diff || !prev) return;
    setExporting(true);
    try {
      if (tab !== "plan") { setTab("plan"); await new Promise((r) => setTimeout(r, 80)); } // 평면이 그려질 때까지
      const svg = stageRef.current?.querySelector<SVGSVGElement>("svg[aria-label^='평면']");
      if (!svg) throw new Error("no_plan");
      const title = `${job.input.filename} · 리비전 ${prev.rev} → ${job.result_revision} 변경 내역 (${diff.count}건)`;
      const lines = [...(diffLines.length ? diffLines : ["바뀐 요소가 없어요"]), "", "초록 테두리 = 바뀌거나 새로 생긴 곳 · 점선 = 지운 것(앞 리비전 자리) · 노란 점선 = 확인 필요"];
      if (how === "png") await downloadPlanPng(svg, title, lines, `${job.input.filename.replace(/\.[^.]+$/, "") || "plan"}-r${job.result_revision}-changes.png`);
      else if (!printPlan(svg, title, lines)) toast({ message: "팝업이 막혀 인쇄 창을 열지 못했어요. 브라우저에서 팝업을 허용해 주세요" });
    } catch {
      toast({ message: "도면 그림을 만들지 못했어요. 다시 시도해 주세요" });
    } finally {
      setExporting(false);
    }
  };

  // 로그인 작업은 파일도 헤더가 있어야 받아진다 → 받아서 blob 주소로(useFileUrl), 받기 링크는 fileLink가 눌렀을 때 받는다
  const glbFile = useFileUrl(job, "glb");
  const glb = glbFile.url;
  const fileErr = (e: ApiError) => toast({ message: e.message, tone: "error" });
  const b = planBounds(plan);
  const doors = plan.openings.filter((o) => o.type === "door").length;
  const planItems = preview.review_items.filter((r) => r.element_id === "plan" || r.element_kind === "dimension");
  const elementItems = preview.review_items.filter((r) => r.element_id !== "plan" && r.element_kind !== "dimension");

  const dxf = job.files.dxf ? fileLink(job, "dxf", fileErr) : null;
  const others = (["glb", "json"] as const).filter((k) => job.files[k]);
  // 요소마다 한 줄: 백엔드가 자신 없어 한 것(review) + 값이 이상한 것(checks). 오류가 있는 요소가 먼저
  const rows = useMemo(() => {
    const ids = [...new Set([...checks.filter((c) => c.id !== "plan").map((c) => c.id), ...elementItems.map((r) => r.element_id)])];
    return ids
      .map((id) => {
        const el = findElement(preview, id);
        const k: Exclude<KindFilter, "all"> = el?.kind === "opening" ? el.el.type : "wall";
        const cs = checkMap.get(id) ?? [];
        return { id, el, kind: k, checks: cs, reviews: elementItems.filter((r) => r.element_id === id), error: cs.some((c) => c.level === "error") };
      })
      .sort((a, b) => Number(b.error) - Number(a.error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checks, preview]);
  const isDone = (r: (typeof rows)[number]) => !r.checks.length && draft.resolved.includes(r.id);
  const shownRows = kind === "all" ? rows : rows.filter((r) => r.kind === kind);
  const left = rows.filter((r) => !isDone(r)).length;
  // 확인할 것 차례로 넘기기 — 지금 보이는 종류(전체·벽·문·창)에서 아직 안 끝난 요소를 목록 순서(오류 먼저)대로.
  // 맞춤법 검사기·코드 리뷰처럼 "다음"으로 하나씩 보고, 확인하면 다음 것으로 넘어간다. 키보드: N 다음 · P 이전
  const queue = shownRows.filter((r) => !isDone(r)).map((r) => r.id);
  const qPos = selected ? queue.indexOf(selected) : -1;
  const step = (dir: 1 | -1, skip?: string) => {
    const q = skip ? queue.filter((id) => id !== skip) : queue;
    if (!q.length) return; // 마지막 것을 확인했으면 그대로 둔다(확인 완료 취소를 바로 누를 수 있게)
    const from = skip ?? selected;
    const i = from ? queue.indexOf(from) : -1;
    if (i < 0) return setSelected(dir > 0 ? q[0] : q[q.length - 1]);
    // queue에서 지금 자리 다음(이전)에 오는 것 중 q에 남은 첫 요소, 끝이면 처음으로 돌아간다
    for (let k = 1; k <= queue.length; k++) {
      const id = queue[(i + dir * k + queue.length * 2) % queue.length];
      if (q.includes(id)) return setSelected(id);
    }
  };
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (document.querySelector("dialog[open], [role=dialog]")) return; // 도면 나누기 같은 창이 떠 있으면 그 창 차례
      const k = e.key.toLowerCase();
      if (k === "n") { e.preventDefault(); stepRef.current(1); }
      else if (k === "p") { e.preventDefault(); stepRef.current(-1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const planChecks = checkMap.get("plan") ?? [];
  const selChecks = selected ? checkMap.get(selected) ?? [] : [];
  const selRisks = selected ? risks.filter((f) => f.elementId === selected) : [];

  return (
    <div className="pt-6">
      {/* 제목 줄: 파일 이름 · 리비전 | 받기 — 주 버튼은 하나(.dxf), 고칠 내용이 남으면 주 버튼은 "적용"으로 넘어간다 */}
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 pb-5">
        <div className="min-w-0">
          <p className="eyebrow mb-2">인식 결과 · 리비전 <span className="tabular-nums">{job.result_revision}</span></p>
          <h1 className="truncate font-display text-display-sm tracking-display">{job.input.filename}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          {others.length ? (
            <p className="flex items-center gap-3 text-body-sm text-ink-3">
              <span>다른 형식</span>
              {others.map((k) => (
                <a key={k} {...fileLink(job, k, fileErr)} className="text-ink-2 underline-offset-4 hover:text-ink hover:underline">.{k}</a>
              ))}
            </p>
          ) : null}
          {/* 건물 보기 하나로: 평면이 여러 개인 도면이면 모든 평면을 따로 올려 건물로 세우고(도면 나누기), 아니면 이 평면을 1층으로 하는 건물.
              전에는 "도면 나누기"와 "건물로 보기"가 따로 있어 무엇이 다른지 알기 어려웠다(2026-12-01) */}
          {/* 건물 화면에서 왔으면 그 건물로 돌아간다 — "건물로 보기"는 이 층 하나짜리 새 건물을 만들어 원래 건물을 잃었다 */}
          {back ? <Button variant="secondary" href={back.hash}>← 건물로 돌아가기</Button>
            : multiPlans ? <Button variant="secondary" onClick={onSplit}>모든 평면을 건물로 보기</Button>
            : onBuilding ? <Button variant="secondary" onClick={onBuilding}>건물로 보기 · 위층 추가</Button> : null}
          {dxf ? (
            <Button {...dxf} variant={pending === 0 ? "primary" : "secondary"}>
              .dxf 받기 <span className={cx("text-label", pending === 0 ? "opacity-80" : "text-ink-3")}>벽별 블록</span>
            </Button>
          ) : null}
          <Button variant="text" onClick={onRestart}>다른 도면</Button>
        </div>
      </header>

      {/* 다시 만드는 중 / 마지막 적용 실패 — 상자 대신 한 줄 */}
      {rebuilding ? (
        <p role="status" className={cx("flex items-center gap-2 border-t py-3 text-body-sm", job.status === "failed" ? "border-danger text-danger" : "border-line text-ink-2")}>
          <span aria-hidden className={cx("size-2 shrink-0 rounded-full", job.status === "failed" ? "bg-danger" : "bg-ink-3")} />
          {job.status === "failed"
            ? `리비전 ${job.revision}을 만들지 못했어요 — ${job.error?.message ?? ""}. 지금 보이는 것은 리비전 ${job.result_revision} 결과예요.`
            : `리비전 ${job.revision}을 만드는 중이에요. 끝날 때까지 리비전 ${job.result_revision}을 보여 줘요.`}
        </p>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-12">
        {/* 왼쪽: 무대(3D · 평면). 테두리 상자 없이 바탕색만, 보기 전환은 무대 위 왼쪽 위 */}
        <section aria-label="보기" className="min-w-0 lg:col-span-8">
          {/* 넓은 화면: 오른쪽 목록을 내려도 무대가 따라온다(sticky) — 전에는 무대가 일찍 끝나 오류를 보며 위아래로 오가야 했다(2026-12-05) */}
          <div className="lg:sticky lg:top-20">
          <div ref={stageRef} className={cx("relative", tab === "3d" ? "stage-backdrop" : "bg-surface")}>
            <div className="absolute top-3 left-3 z-20">
              <Segmented
                label="보기"
                floating
                size="sm"
                value={tab}
                onChange={setTab}
                options={[{ value: "3d", label: "3D" }, { value: "plan", label: "평면", count: pending || undefined }]}
              />
            </div>
            {/* 이 그림이 무엇인지 — 건물 화면 3D와 다르다(자세한 것은 메뉴 "사용법") */}
            {tab === "3d"
              ? <StageNote title="받게 될 결과 그대로" detail="이 층 하나 · 적용해야 바뀌어요" />
              : <StageNote title="고친 내용 미리보기" detail="적용 전에도 바로 보여요" />}
            {tab === "3d" ? (
              job.files.glb && !viewerErr && !glbFile.error ? (
                !glb ? <p className="grid aspect-4/3 place-items-center p-6 text-center text-body-sm text-ink-3">3D 파일을 받는 중…</p> :
                <Suspense fallback={<div className="aspect-4/3" />}>
                  <Viewer3D
                    url={glb}
                    modelKey={job.id}
                    plan={plan}
                    selected={selected}
                    review={reviewIds}
                    issues={issueIds}
                    onSelect={setSelected}
                    onError={setViewerErr}
                    overlay={busy ? `리비전 ${job.revision} 만드는 중…` : pending ? "고친 내용은 평면에 먼저 보이고, 3D는 적용하면 바뀌어요" : null}
                  />
                </Suspense>
              ) : (
                <p className="grid aspect-4/3 place-items-center p-6 text-center text-body-sm text-ink-3">{viewerErr ?? glbFile.error ?? "3D 파일이 없어요."}</p>
              )
            ) : (
              <>
                <div className={cx("aspect-4/3 px-3 pt-14 pb-3", imagePlan && "md:pb-16")}>
                  <PlanView plan={preview} removed={removed} review={reviewIds} risky={issueIds} selected={selected} onSelect={setSelected} overlay={overlay} diff={diff && diffOn && pending === 0 ? diff : null} />
                </div>
                {imagePlan ? (
                  <StageBar label="원본 도면">
                    {source.img ? (
                      <>
                        <Checkbox size="sm" label="원본 겹쳐 보기" checked={overlayOn} onChange={(e) => setOverlayOn(e.target.checked)} />
                        <label className={cx("flex min-w-48 flex-1 items-center gap-3 text-label text-ink-2", !overlayOn && "opacity-50")}>
                          <span className="shrink-0">진하기</span>
                          <input type="range" min={0.1} max={1} step={0.05} value={overlayOpacity} disabled={!overlayOn}
                            onChange={(e) => setOverlayOpacity(Number(e.target.value))}
                            className="min-w-0 flex-1 accent-(--color-ink)" aria-valuetext={`${Math.round(overlayOpacity * 100)}%`} />
                          <span className="w-10 shrink-0 text-right tabular-nums text-ink">{Math.round(overlayOpacity * 100)}%</span>
                        </label>
                      </>
                    ) : source.img === null ? (
                      <span className="text-label text-ink-3">이 브라우저에 원본이 없어요(다른 기기에서 올렸거나 기록을 지웠어요)</span>
                    ) : (
                      <span className="text-label text-ink-3">원본을 찾는 중…</span>
                    )}
                    {source.img !== undefined ? (
                      <label className="cursor-pointer text-label text-ink-2 underline underline-offset-4 hover:text-ink">
                        {source.img ? "다른 원본 고르기" : "원본 고르기"}
                        <input type="file" accept=".png,.jpg,.jpeg,.bmp,.webp,.tif,.tiff" className="sr-only"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (!f) return;
                            setPickErr(undefined);
                            try { await source.pick(f); setOverlayOn(true); } catch { setPickErr("이 파일은 브라우저에서 열 수 없어요. PNG·JPG로 골라 주세요."); }
                          }} />
                      </label>
                    ) : null}
                  </StageBar>
                ) : null}
              </>
            )}
          </div>
          {tab === "plan" && (overlayMismatch || pickErr) ? (
            <p role="status" className="mt-3 text-label text-ink-2">
              {pickErr ?? `원본(${source.img!.width} × ${source.img!.height} px)과 인식에 쓴 그림(${plan.source.width_px} × ${plan.source.height_px} px)의 가로세로 비가 달라 정확히 겹치지 않아요. 다른 그림을 골랐거나, 시험용 모델이 돌고 있을 수 있어요.`}
            </p>
          ) : null}
          {/* 무대 아래: 색 약속 + 수치 한 줄 */}
          <Legend changed={!!diff && diffOn && pending === 0 && tab === "plan"} />
          <SpecList
            layout="row"
            className="mt-5"
            items={[
              { label: "크기", value: `${(b.w / 1000).toFixed(2)} × ${(b.h / 1000).toFixed(2)}`, unit: "m" },
              { label: "벽", value: plan.walls.length, unit: "개" },
              { label: "문 · 창", value: `${doors} · ${plan.openings.length - doors}`, unit: "개" },
              { label: "축척", value: SCALE_LABEL[plan.scale.source], note: plan.scale.estimated ? "추정값 — 오른쪽에서 맞춰요" : undefined },
            ]}
          />
          </div>
        </section>

        {/* 오른쪽 패널 하나: 번호 붙은 묶음을 선으로 나눈다 */}
        <aside aria-label="확인하고 고치기" className="min-w-0 lg:col-span-4">
          {/* 평면이 여러 개인 도면 알림 (백엔드는 가장 큰 평면만 변환) */}
          {multiPlans ? (
            <div role="status" className="mb-5 border-t-2 border-(--color-review) pt-4">
              <p className="text-body-sm font-semibold text-ink">이 도면에는 평면이 여러 개 있어요</p>
              <p className="mt-1 text-body-sm text-ink-2">지금은 가장 큰 평면 하나만 변환했어요. 모든 평면을 따로 올려 각각 건물로 세우고, 같은 건물의 층이면 쌓아 볼 수 있어요.</p>
              <Button variant="secondary" size="sm" className="mt-3" onClick={onSplit}>모든 평면을 건물로 보기</Button>
            </div>
          ) : null}
          <ScalePanel plan={plan} draft={draft} setDraft={setDraft} items={planItems} />

          <PanelSection n="02" title="고른 요소">
            {selected ? (
              <>
                {selChecks.length ? <CheckNotes checks={selChecks} fixFor={checkFix} onFix={(f) => addFixes([f])} className="mb-4" /> : null}
                {selRisks.length ? <RiskNotes risks={selRisks} fixFor={riskFix} onFix={(f) => addFixes([f])} className="mb-4" /> : null}
                <Inspector key={selected} plan={plan} preview={preview} draft={draft} setDraft={setDraft} id={selected} onSelect={setSelected} onResolved={(id) => step(1, id)} />
              </>
            ) : (
              <p className="text-body-sm text-ink-3">3D나 평면에서 벽·문·창을 누르면 여기서 값을 고칠 수 있어요.</p>
            )}
          </PanelSection>

          <PanelSection n="03" title="확인 필요" meta={`${left}개 남음`}>
            {planChecks.length ? <CheckNotes checks={planChecks} fixFor={checkFix} onFix={(f) => addFixes([f])} className="mb-3" /> : null}
            {sureCheckFixes.length ? (
              <SureFixes fixes={sureCheckFixes} onAdd={() => addFixes(sureCheckFixes)}
                note="값이 하나로 정해지는 것만 담아요(벽 밖 문·창 옮기기, 높이 맞추기 등). 지우기는 요소를 골라 하나씩 해요." />
            ) : null}
            {rows.length ? (
              <>
                {/* 객체 종류별로 걸러 보기 — 숫자는 그 종류에서 걸린 요소 수 */}
                <Segmented
                  label="종류"
                  size="sm"
                  value={kind}
                  onChange={setKind}
                  className="mb-2"
                  options={([["all", "전체"], ["wall", "벽"], ["door", "문"], ["window", "창"]] as const).map(([v, label]) => ({
                    value: v, label, count: (v === "all" ? rows : rows.filter((r) => r.kind === v)).length || undefined,
                  }))}
                />
                {/* 차례로 넘기기 */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-line py-2" role="group" aria-label="확인할 것 차례로 보기">
                  {queue.length ? (
                    <>
                      <span className="text-body-sm text-ink-2">
                        확인할 것 <span className="tabular-nums text-ink">{qPos >= 0 ? `${qPos + 1} / ${queue.length}` : `${queue.length}개`}</span>
                      </span>
                      <span className="ml-auto flex items-center gap-1">
                        <Button size="sm" variant="text" onClick={() => step(-1)} aria-keyshortcuts="P">‹ 이전</Button>
                        <Button size="sm" variant="secondary" onClick={() => step(1)} aria-keyshortcuts="N">{qPos >= 0 ? "다음 ›" : "처음부터 보기 ›"}</Button>
                      </span>
                      <span className="w-full text-label text-ink-3">키보드 N 다음 · P 이전 · 확인하면 다음 것으로 넘어가요</span>
                    </>
                  ) : (
                    <span className="text-body-sm text-ink-2">이 종류는 모두 확인했어요.</span>
                  )}
                </div>
                <ul className="divide-y divide-line">
                  {shownRows.map((r) => {
                    const done = isDone(r);
                    const open = selected === r.id;
                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() => setSelected(open ? null : r.id)}
                          aria-pressed={open}
                          className={cx("flex w-full items-baseline gap-3 py-3 text-left transition-colors duration-150 hover:bg-surface-2 aria-pressed:bg-surface-2", done && "text-ink-3")}
                        >
                          <span aria-hidden className={cx("size-2 shrink-0 rounded-full", done ? "bg-line-strong" : r.error ? "bg-(--color-risk)" : "bg-(--color-review)")} />
                          <span className="min-w-0 flex-1">
                            <span className={cx("block text-body-sm font-medium", done && "line-through")}>{elementName(r.el, r.id)}</span>
                            {r.checks.map((c, ci) => (
                              <span key={`${c.code}-${ci}`} className="block text-label">
                                <span className={c.level === "error" ? "font-medium text-danger" : "text-ink-2"}>{c.title}</span>
                                <span className="text-ink-3"> · {c.detail}</span>
                              </span>
                            ))}
                            {r.reviews.map((v, i) => (
                              <span key={i} className="block text-label text-ink-3">{REASON_LABEL[v.reason]} · 신뢰도 <span className="tabular-nums">{Math.round(v.confidence * 100)}%</span></span>
                            ))}
                          </span>
                          {done ? <Badge>확인함</Badge> : r.error ? <Badge tone="danger">오류</Badge> : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {!shownRows.length ? <p className="py-3 text-body-sm text-ink-3">이 종류에는 확인할 요소가 없어요.</p> : null}
              </>
            ) : (
              <p className="text-body-sm text-ink-3">벽·문·창을 하나씩 점검했어요. 확인할 요소가 없어요.</p>
            )}
          </PanelSection>

          <PanelSection n="04" title="위험 검토" meta={`${risks.length}건 · ${USE_LABEL[use]} 기준`}>
            <Select label="건물 용도" value={use} onChange={(e) => setUse(e.target.value as UseKey)}
              options={(Object.keys(USE_LABEL) as UseKey[]).map((k) => ({ value: k, label: USE_LABEL[k] }))} />
            {sureRiskFixes.length ? (
              <SureFixes className="mt-3" fixes={sureRiskFixes} onAdd={() => addFixes(sureRiskFixes)}
                note="문 폭 넓히기(벽에 자리가 있을 때만)·벽 두께·낮은 천장. 도면과 실제가 다를 수 있으니 평면에서 확인해 주세요." />
            ) : null}
            {risks.length ? (
              <ul className="mt-3 divide-y divide-line border-y border-line" aria-label="위험 요소">
                {risks.map((f, i) => {
                  const pickable = f.kind !== "floor";
                  const on = selected === f.elementId;
                  const body = (
                    <>
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="text-body-sm font-medium text-ink">{f.kind === "floor" ? "바닥·천장" : elementName(findElement(preview, f.elementId), f.elementId)} · {f.title}</span>
                        <span className={cx("shrink-0 text-label", f.level === "law" ? "font-medium text-danger" : "text-ink-3")}>{LEVEL_LABEL[f.level]}</span>
                      </span>
                      <span className="block text-label tabular-nums text-ink-2"><span className="font-medium text-danger">{f.measured}</span> → 기준 {f.standard}</span>
                    </>
                  );
                  return (
                    <li key={`${f.key}-${f.title}-${i}`}>
                      {pickable ? (
                        <button type="button" onClick={() => setSelected(on ? null : f.elementId)} aria-pressed={on}
                          className="block w-full py-2.5 text-left transition-colors duration-150 hover:bg-surface-2 aria-pressed:bg-surface-2">{body}</button>
                      ) : <div className="py-2.5">{body}</div>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-3 text-body-sm text-ink-3">이 층에서는 {USE_LABEL[use]} 기준에 못 미치는 곳을 찾지 못했어요.</p>
            )}
            <p className="mt-2 text-label text-ink-3">이 층만 봐요(천장 높이·문 폭·벽 두께). 계단·위층 창 추락은 건물 화면에서 층을 쌓아 검토해요. 참고용이에요 — 법령 원문으로 확인해 주세요.</p>
          </PanelSection>

          <PanelSection n="05" title="바뀔 내용" meta={`${pending}개`}>
            {changes.length ? (
              <ul className="space-y-1.5">
                {changes.map((c) => (
                  <li key={c.key} className="flex items-baseline justify-between gap-3 text-body-sm">
                    <span className="text-ink-2">{c.text}</span>
                    <button type="button" className="shrink-0 text-label text-ink-3 underline-offset-4 hover:text-ink hover:underline" onClick={() => setDraft(c.undo(draft))}>
                      되돌리기
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body-sm text-ink-3">고친 내용이 없어요. 고친 뒤 한 번에 적용해요.</p>
            )}
            {applyErr ? <p className="mt-3 text-body-sm text-danger" role="alert">{applyErr}</p> : null}
            <div className="mt-5 flex gap-2">
              <Button
                onClick={apply}
                loading={sending}
                variant={pending ? "primary" : "secondary"}
                disabledReason={busy ? "다시 만드는 중이에요" : !pending ? "고친 내용이 없어요" : undefined}
                className="flex-1"
              >
                {busy ? "만드는 중…" : `적용해서 다시 만들기${pending ? ` (${pending})` : ""}`}
              </Button>
              {pending ? <Button variant="secondary" onClick={() => setDraft(emptyDraft())}>모두 취소</Button> : null}
            </div>
            <p className="mt-2 text-label text-ink-3">인식을 다시 하지 않고, 고친 값으로 3D와 .dxf만 다시 만들어요.</p>
          </PanelSection>

          {diff && prev ? (
            <PanelSection n="06" title="바뀐 부분" meta={`리비전 ${prev.rev} → ${job.result_revision} · ${diff.count}건`}>
              {diffLines.length ? (
                <ul className="max-h-64 space-y-1 overflow-y-auto text-body-sm text-ink-2" aria-label="앞 리비전과 달라진 것">
                  {diffLines.map((l, i) => <li key={i}>{l}</li>)}
                </ul>
              ) : <p className="text-body-sm text-ink-3">앞 리비전과 달라진 벽·문·창이 없어요.</p>}
              <Checkbox size="sm" className="mt-3" label="평면에 바뀐 곳 표시" checked={diffOn} onChange={(e) => { setDiffOn(e.target.checked); if (e.target.checked) setTab("plan"); }} />
              {pending ? <p className="mt-1 text-label text-ink-3">바뀔 내용이 남아 있는 동안에는 평면에 표시하지 않아요.</p> : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" loading={exporting} onClick={() => exportDiff("png")}>변경 내역 도면 받기 (PNG)</Button>
                <Button size="sm" variant="text" onClick={() => exportDiff("print")}>인쇄 · PDF로 저장</Button>
              </div>
              <p className="mt-2 text-label text-ink-3">적용하기 전 리비전을 이 브라우저에 남겨 두고 비교해요 — 다른 기기에서는 보이지 않아요. 바뀐 상태의 .dxf는 위 ".dxf 받기"로 받아요.</p>
            </PanelSection>
          ) : null}

          <AllElements plan={plan} removed={removed} selected={selected} onSelect={setSelected} flagged={new Set(rows.filter((r) => !isDone(r)).map((r) => r.id))} errors={issueIds} />
        </aside>
      </div>
    </div>
  );
}

/** 색 약속 — 2D·3D가 같은 색을 쓴다 */
function Legend({ changed }: { changed?: boolean }) {
  const items: [string, string, boolean?][] = [
    ["외벽", "bg-(--color-wall-ext)"],
    ["내벽", "bg-(--color-wall)"],
    ["문", "bg-(--color-door)"],
    ["창", "bg-(--color-window)"],
    ["확인 필요", "border-2 border-dashed border-(--color-review)", true],
    ["오류", "border-2 border-(--color-risk)", true],
    ["고른 것", "border-2 border-accent", true],
    ...(changed ? [["바뀐 곳", "border-2 border-(--color-changed)", true] as [string, string, boolean]] : []),
  ];
  return (
    <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-label text-ink-3" aria-label="색 설명">
      {items.map(([t, c]) => (
        <li key={t} className="flex items-center gap-2">
          <span aria-hidden className={cx("size-3", c)} />
          {t}
        </li>
      ))}
    </ul>
  );
}

/** 축척 — 추정이면 눈에 띄게, 건물 가로 길이로 맞추기 */
function ScalePanel({ plan, draft, setDraft, items }: { plan: Plan; draft: Draft; setDraft: (d: Draft) => void; items: Plan["review_items"] }) {
  const cur = draft.scale && "building_width_mm" in draft.scale ? draft.scale.building_width_mm : null;
  const [text, setText] = useState(cur ? String(cur / 1000) : "");
  const [err, setErr] = useState<string>();
  const est = plan.scale.estimated;
  const now = buildingWidthMm(plan);
  return (
    <PanelSection n="01" title={est ? "실제 크기를 추정했어요" : "실제 크기"} tone={est ? "review" : undefined} meta={est ? <Badge dot>추정</Badge> : undefined}>
      <p className="text-body-sm text-ink-2">
        {SCALE_LABEL[plan.scale.source]}. 지금 건물 가로 길이는 <span className="tabular-nums text-ink">{(now / 1000).toFixed(2)} m</span>예요.
        {est ? " 실제 길이를 알면 넣어 주세요 — 모든 치수가 그에 맞게 바뀌어요." : ""}
      </p>
      {items.map((r, i) => (
        <p key={i} className="mt-1 text-label text-ink-3">{REASON_LABEL[r.reason]}{r.message ? ` — ${r.message}` : ""}</p>
      ))}
      <form
        className="mt-3 flex items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = Number(text.replace(/,/g, ""));
          if (!Number.isFinite(v) || v <= 0) return setErr("0보다 큰 숫자로 넣어 주세요");
          setErr(undefined);
          // 사람은 m로 넣고, 서버에는 mm로 보낸다
          setDraft({ ...draft, scale: { building_width_mm: Math.round(v * 1000) } });
        }}
      >
        <div className="min-w-0 flex-1">
          <TextField
            label="건물 가로 길이"
            hideLabel
            inputMode="decimal"
            placeholder={`예: ${(now / 1000).toFixed(1)}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            trailing={<span className="text-label text-ink-3">m</span>}
            error={err}
            hint="가장 바깥 벽 중심선 사이, 가로 방향"
          />
        </div>
        <Button type="submit" variant="secondary">맞추기</Button>
      </form>
      {cur ? <p className="mt-2 text-label text-ink-2">적용하면 가로 <span className="tabular-nums">{mm(cur)}</span> mm로 맞춰요</p> : null}
    </PanelSection>
  );
}

/** 모든 요소 — 3D·평면을 쓰기 어려울 때(키보드 등) 목록으로 고르기 */
function AllElements({ plan, removed, selected, onSelect, flagged, errors }: { plan: Plan; removed: Set<string>; selected: string | null; onSelect: (id: string) => void; flagged: Set<string>; errors: Set<string> }) {
  return (
    <details className="border-t border-line py-5">
      <summary className="cursor-pointer text-body-sm font-medium text-ink-2 hover:text-ink">
        모든 벽·문·창 ({plan.walls.length + plan.openings.length})
      </summary>
      <ul className="mt-2 grid grid-cols-2 gap-1">
        {[...plan.walls.map((w) => ({ id: w.id, t: elementName({ kind: "wall", el: w }) })), ...plan.openings.map((o) => ({ id: o.id, t: `${OPENING_LABEL[o.type]} ${o.id}` }))].map((x) => (
          <li key={x.id}>
            <button
              type="button"
              onClick={() => onSelect(x.id)}
              aria-pressed={selected === x.id}
              className={cx("flex w-full items-center gap-2 px-2 py-1.5 text-left text-body-sm transition-colors duration-150 hover:bg-surface-2 aria-pressed:bg-ink aria-pressed:text-bg", removed.has(x.id) && "text-ink-3 line-through")}
            >
              {flagged.has(x.id) ? <span aria-label={errors.has(x.id) ? "오류" : "확인 필요"} className={cx("size-1.5 shrink-0 rounded-full", errors.has(x.id) ? "bg-(--color-risk)" : "bg-(--color-review)")} /> : null}
              {x.t}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** 위험 검토에서 걸린 내용 — 기준·근거·왜 위험한지 */
function RiskNotes({ risks, className, fixFor, onFix }: { risks: Finding[]; className?: string; fixFor: (f: Finding) => Fix | null; onFix: (f: Fix) => void }) {
  return (
    <ul className={cx("space-y-2", className)}>
      {risks.map((f, i) => (
        <li key={`${f.title}-${i}`} className={cx("border-l-2 pl-3", f.level === "law" ? "border-(--color-risk)" : "border-line-strong")}>
          <p className="text-body-sm font-medium text-ink">{f.title} <span className="text-label font-normal text-ink-3">· {LEVEL_LABEL[f.level]} · {f.measured} → {f.standard}</span></p>
          <p className="text-label text-ink-2">{f.why}</p>
          <p className="text-label text-ink-3">근거: {f.basis}</p>
          <FixButton fix={fixFor(f)} onFix={onFix} />
        </li>
      ))}
    </ul>
  );
}

/** 점검에서 걸린 내용 — 무엇이 이상한지와 어떻게 고치는지 */
function CheckNotes({ checks, className, fixFor, onFix }: { checks: Check[]; className?: string; fixFor: (c: Check) => Fix | null; onFix: (f: Fix) => void }) {
  return (
    <ul className={cx("space-y-2", className)}>
      {checks.map((c, i) => (
        <li key={`${c.code}-${i}`} className={cx("border-l-2 pl-3", c.level === "error" ? "border-(--color-risk)" : "border-(--color-review)")}>
          <p className="text-body-sm font-medium text-ink">{c.title} <span className="text-label font-normal text-ink-3">· {c.detail}</span></p>
          <p className="text-label text-ink-2">{c.fix}</p>
          <FixButton fix={fixFor(c)} onFix={onFix} />
        </li>
      ))}
    </ul>
  );
}

/** 고치기 버튼 하나 — 누르면 "바뀔 내용"에 담는다(서버로 바로 보내지 않는다) */
function FixButton({ fix, onFix }: { fix: Fix | null; onFix: (f: Fix) => void }) {
  if (!fix) return null;
  return (
    <Button size="sm" variant="secondary" className="mt-1.5" onClick={() => onFix(fix)}>
      고치기 · {fix.label}
    </Button>
  );
}

/** 확실한 고치기를 한 번에 담기 */
function SureFixes({ fixes, onAdd, note, className }: { fixes: Fix[]; onAdd: () => void; note: string; className?: string }) {
  const n = new Set(fixes.map((f) => f.key)).size;
  return (
    <div className={cx("mb-3", className)}>
      <Button size="sm" variant="secondary" onClick={onAdd}>확실한 것 모두 바뀔 내용에 담기 ({n})</Button>
      <p className="mt-1 text-label text-ink-3">{note}</p>
    </div>
  );
}
