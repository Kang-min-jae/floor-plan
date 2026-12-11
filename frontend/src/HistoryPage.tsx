// 내 기록 — 내가 올린 도면을 최근 것부터 보여 준다. 누르면 그 결과(작업 화면)가 다시 열린다.
// 로그인 안 함: 이 브라우저에 남긴 기록(history.ts historyStore). 로그인함: 서버의 내 도면(useDrawings) + 로그인 전에 이 브라우저에 남긴 기록.
// 상태(인식 중·완료·실패·만료)는 열 때 작업마다 서버에 한 번씩 묻는다.
import { useState } from "react";
import { Badge, Button, EmptyState, cx, useToast } from "@design";
import { deleteDrawing, drawingFile, errorText, fileLink, reconvertDrawing, saveBlob, type Drawing, type Job } from "./api";
import { useAuth } from "./auth";
import { DRAWINGS_CHANGED, historyStore, historyTime, useDrawings, useHistory, type HistoryItem } from "./history";
import { useJobs } from "./useJob";

type State = { label: string; tone: "neutral" | "accent" | "danger" | "success"; open: boolean };

/** 작업 상태 → 한 줄 표시. undefined = 아직 묻는 중, null = 서버에 없음(보관 기간이 지났거나 지워짐) */
function stateOf(job: Job | null | undefined): State {
  if (job === undefined) return { label: "확인 중", tone: "neutral", open: true };
  if (job === null) return { label: "만료됨", tone: "neutral", open: false };
  if (job.result_revision !== null) return { label: job.status === "queued" || job.status === "running" ? "다시 만드는 중" : "완료", tone: "success", open: true };
  if (job.status === "failed") return { label: "실패", tone: "danger", open: true };
  return { label: "인식 중", tone: "accent", open: true };
}

export function HistoryPage() {
  const auth = useAuth();
  if (auth.status === "user") return <DrawingsPage name={auth.user.name} />;
  return <LocalHistory canLogin={auth.status !== "disabled"} />;
}

function LocalHistory({ canLogin }: { canLogin: boolean }) {
  const { items } = useHistory();
  const jobs = useJobs((items ?? []).map((x) => x.jobId));
  const [confirmClear, setConfirmClear] = useState(false);

  if (items === null) return null; // 기록을 읽는 중(한순간)

  if (!items.length)
    return (
      <EmptyState
        kind="empty"
        className="pt-16"
        title="아직 올린 도면이 없어요"
        description={canLogin
          ? "평면도를 올리면 여기에 모여서, 나중에 다시 열어 볼 수 있어요. 기록은 이 브라우저에만 저장돼요. 로그인하면 다른 기기에서도 볼 수 있어요."
          : "평면도를 올리면 여기에 모여서, 나중에 다시 열어 볼 수 있어요. 기록은 이 브라우저에만 저장돼요."}
        action={<Button href="#">평면도 올리기</Button>}
      />
    );

  return (
    <div className="grid gap-12 pt-16 lg:grid-cols-12">
      <div className="min-w-0 lg:col-span-8">
        <p className="eyebrow mb-4">내 기록</p>
        <h1 className="font-display text-display tracking-display">올린 도면</h1>
        <ul className="mt-10 divide-y divide-line border-y border-line" aria-label="올린 도면 목록">
          {items.map((it) => (
            <Row key={it.jobId} item={it} job={jobs[it.jobId]} />
          ))}
        </ul>
      </div>

      <aside className="min-w-0 lg:col-span-4 lg:pt-24">
        <div className="border-t border-ink pt-3 text-body-sm text-ink-2">
          <p><span className="tabular-nums">{items.length}</span>개 · 최근 것부터</p>
          <p className="mt-3">기록은 <b className="font-semibold text-ink">이 브라우저에만</b> 저장돼요. 다른 기기나 다른 브라우저에서는 보이지 않아요.</p>
          {canLogin ? <p className="mt-3"><a href="#login" className="text-ink underline underline-offset-4">로그인</a>하면 올린 도면이 계정에 남아 다른 기기에서도 열 수 있어요.</p> : null}
          <p className="mt-3">결과 파일은 서버 보관 기간이 지나면 지워져서 "만료됨"으로 바뀌어요. 필요한 결과는 .dxf로 받아 두세요.</p>
          <p className="mt-3 text-label text-ink-3">같은 브라우저를 쓰는 사람도 이 목록을 볼 수 있어요. 공용 PC라면 다 쓴 뒤 기록을 지워 주세요.</p>
        </div>
        <div className="mt-6">
          {confirmClear ? (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="기록 모두 지우기 확인">
              <span className="text-body-sm text-ink">기록을 모두 지울까요? 서버의 결과는 지워지지 않아요.</span>
              <Button size="sm" variant="danger" onClick={() => { historyStore.clear(); setConfirmClear(false); }}>모두 지우기</Button>
              <Button size="sm" variant="text" onClick={() => setConfirmClear(false)}>취소</Button>
            </div>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => setConfirmClear(true)}>기록 모두 지우기</Button>
          )}
        </div>
      </aside>
    </div>
  );
}

function Row({ item, job }: { item: HistoryItem; job: Job | null | undefined }) {
  const st = stateOf(job);
  const dxf = job?.files.dxf ? fileLink(job, "dxf") : null;
  const failed = job && job.status === "failed" && job.result_revision === null;
  return (
    <li className="flex flex-wrap items-baseline gap-x-6 gap-y-2 py-4">
      <div className="min-w-0 flex-1">
        {st.open ? (
          <a href={`#job-${item.jobId}`} className="block truncate text-body font-medium text-ink underline-offset-4 hover:underline">{item.filename}</a>
        ) : (
          <span className="block truncate text-body font-medium text-ink-3">{item.filename}</span>
        )}
        <p className="mt-1 text-label text-ink-3">
          <time dateTime={item.at}>{historyTime(item.at)}</time>
          {item.sheet ? <> · ‘{item.sheet}’에서 나눈 평면</> : null}
          {job?.result_revision ? <> · 리비전 <span className="tabular-nums">{job.result_revision}</span></> : null}
        </p>
        {failed ? <p className="mt-1 text-label text-danger">{errorText(job.error?.code ?? "", job.error?.message)}</p> : null}
      </div>
      {/* 좁은 화면에서는 줄을 바꿔 375px 안에 들어오게(shrink-0이면 목록이 5px 넘쳤다) */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Badge tone={st.tone} className={cx(!st.open && "opacity-70")}>{st.label}</Badge>
        {dxf ? <a {...dxf} className="text-label text-ink-2 underline-offset-4 hover:text-ink hover:underline">.dxf 받기</a> : null}
        <button type="button" onClick={() => historyStore.remove(item.jobId)} aria-label={`${item.filename} 기록에서 지우기`} className="text-label text-ink-3 underline-offset-4 hover:text-ink hover:underline">
          기록에서 지우기
        </button>
      </div>
    </li>
  );
}

// ─── 내 도면 (로그인) ─────────────────────────────────────────────────────

function DrawingsPage({ name }: { name: string }) {
  const { items, error } = useDrawings(true);
  const local = useHistory().items ?? [];
  const jobs = useJobs((items ?? []).flatMap((d) => (d.latest_job_id ? [d.latest_job_id] : [])));

  if (error && !items)
    return <EmptyState kind="error" className="pt-16" title="내 도면을 불러오지 못했어요" description={error} action={<Button href="#history" onClick={() => location.reload()}>다시 불러오기</Button>} />;
  if (items === null) return null;

  return (
    <div className="grid gap-12 pt-16 lg:grid-cols-12">
      <div className="min-w-0 lg:col-span-8">
        <p className="eyebrow mb-4">내 도면 · {name}</p>
        <h1 className="font-display text-display tracking-display">올린 도면</h1>
        {items.length ? (
          <ul className="mt-10 divide-y divide-line border-y border-line" aria-label="내 도면 목록">
            {items.map((d) => (
              <DrawingRow key={d.id} d={d} job={d.latest_job_id ? jobs[d.latest_job_id] : null} />
            ))}
          </ul>
        ) : (
          <EmptyState kind="empty" className="mt-10 border-y border-line py-12" title="아직 올린 도면이 없어요"
            description="로그인한 채로 평면도를 올리면 여기에 남아요." action={<Button href="#">평면도 올리기</Button>} />
        )}
        {local.length ? (
          <section className="mt-16" aria-label="이 브라우저의 기록">
            <h2 className="font-display text-title tracking-title">이 브라우저에만 남은 기록</h2>
            <p className="mt-1 text-label text-ink-3">로그인하지 않고 올린 도면이에요. 계정에는 들어가지 않아요.</p>
            <LocalRows items={local} />
          </section>
        ) : null}
      </div>

      <aside className="min-w-0 lg:col-span-4 lg:pt-24">
        <div className="border-t border-ink pt-3 text-body-sm text-ink-2">
          <p><span className="tabular-nums">{items.length}</span>개 · 최근 것부터</p>
          <p className="mt-3">원본 도면은 <b className="font-semibold text-ink">계정에</b> 남아 다른 기기에서도 열 수 있어요. 지우기 전까지 남아요.</p>
          <p className="mt-3">3D·.dxf 결과는 서버 보관 기간(72시간)이 지나면 지워져요. 그때는 "다시 변환"으로 원본에서 새로 만들 수 있어요 — 고쳐 둔 내용은 새 결과에 넘어가지 않으니, 필요한 결과는 .dxf로 받아 두세요.</p>
          <p className="mt-3 text-label text-ink-3">같은 PC를 쓰는 사람이 있으면 다 쓴 뒤 로그아웃해 주세요.</p>
        </div>
      </aside>
    </div>
  );
}

function LocalRows({ items }: { items: HistoryItem[] }) {
  const jobs = useJobs(items.map((x) => x.jobId));
  return (
    <ul className="mt-4 divide-y divide-line border-y border-line" aria-label="이 브라우저의 기록 목록">
      {items.map((it) => <Row key={it.jobId} item={it} job={jobs[it.jobId]} />)}
    </ul>
  );
}

const sizeText = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1024))}KB`);

function DrawingRow({ d, job }: { d: Drawing; job: Job | null | undefined }) {
  const toast = useToast();
  const [busy, setBusy] = useState<"reconvert" | "delete" | "file" | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  // 결과가 없으면(아직 변환 안 함·보관 기간 지남) 다시 변환
  const expired = !d.latest_job_id || job === null;
  const st = expired ? { label: "결과 만료", tone: "neutral" as const, open: false } : stateOf(job);
  const failed = job && job.status === "failed" && job.result_revision === null;
  const dxf = job?.files.dxf ? fileLink(job, "dxf", (e) => toast({ message: e.message, tone: "error" })) : null;

  const reconvert = async () => {
    setBusy("reconvert");
    try {
      const j = await reconvertDrawing(d.id);
      window.dispatchEvent(new Event(DRAWINGS_CHANGED));
      location.hash = `#job-${j.id}`;
    } catch (e) {
      toast({ message: (e as Error).message, tone: "error" });
      setBusy(null);
    }
  };
  const remove = async () => {
    setBusy("delete");
    try {
      await deleteDrawing(d.id);
      window.dispatchEvent(new Event(DRAWINGS_CHANGED));
    } catch (e) {
      toast({ message: (e as Error).message, tone: "error" });
      setBusy(null);
      setConfirmDel(false);
    }
  };
  const original = async () => {
    setBusy("file");
    try {
      saveBlob(await drawingFile(d), d.filename);
    } catch (e) {
      toast({ message: (e as Error).message, tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1">
          {st.open && job ? (
            <a href={`#job-${job.id}`} className="block truncate text-body font-medium text-ink underline-offset-4 hover:underline">{d.filename}</a>
          ) : (
            <span className="block truncate text-body font-medium text-ink">{d.filename}</span>
          )}
          <p className="mt-1 text-label text-ink-3">
            <time dateTime={d.created_at}>{historyTime(d.created_at)}</time>
            {" · "}{d.source_type === "dxf" ? "DXF" : "이미지"} <span className="tabular-nums">{sizeText(d.size_bytes)}</span>
            {job?.result_revision ? <> · 리비전 <span className="tabular-nums">{job.result_revision}</span></> : null}
          </p>
          {failed ? <p className="mt-1 text-label text-danger">{errorText(job.error?.code ?? "", job.error?.message)}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Badge tone={st.tone} className={cx(expired && "opacity-70")}>{st.label}</Badge>
          {expired || failed ? (
            <Button size="sm" variant="secondary" loading={busy === "reconvert"} onClick={reconvert}>다시 변환</Button>
          ) : null}
          {dxf ? <a {...dxf} className="text-label text-ink-2 underline-offset-4 hover:text-ink hover:underline">.dxf 받기</a> : null}
          <button type="button" disabled={busy === "file"} onClick={original} className="text-label text-ink-2 underline-offset-4 hover:text-ink hover:underline disabled:opacity-50">원본 받기</button>
          <button type="button" onClick={() => setConfirmDel(true)} aria-label={`${d.filename} 지우기`} className="text-label text-ink-3 underline-offset-4 hover:text-ink hover:underline">지우기</button>
        </div>
      </div>
      {confirmDel ? (
        <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label={`${d.filename} 지우기 확인`}>
          <span className="text-body-sm text-ink">원본과 3D·.dxf 결과가 서버에서 모두 지워져요. 되돌릴 수 없어요.</span>
          <Button size="sm" variant="danger" loading={busy === "delete"} onClick={remove}>지우기</Button>
          <Button size="sm" variant="text" onClick={() => setConfirmDel(false)}>취소</Button>
        </div>
      ) : null}
    </li>
  );
}
