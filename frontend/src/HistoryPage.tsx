// 내 기록 — 내가 올린 도면을 최근 것부터 보여 준다. 누르면 그 결과(작업 화면)가 다시 열린다.
// 기록은 history.ts가 들고 있다(지금은 이 브라우저에만). 상태(인식 중·완료·실패·만료)는 열 때 작업마다 서버에 한 번씩 묻는다.
import { useState } from "react";
import { Badge, Button, EmptyState, cx } from "@design";
import { downloadName, errorText, fileUrl, type Job } from "./api";
import { historyStore, historyTime, useHistory, type HistoryItem } from "./history";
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
        description="평면도를 올리면 여기에 모여서, 나중에 다시 열어 볼 수 있어요. 기록은 이 브라우저에만 저장돼요."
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
  const dxf = job ? fileUrl(job, "dxf") : null;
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
        {dxf && job ? <a href={dxf} download={downloadName(job, "dxf")} className="text-label text-ink-2 underline-offset-4 hover:text-ink hover:underline">.dxf 받기</a> : null}
        <button type="button" onClick={() => historyStore.remove(item.jobId)} aria-label={`${item.filename} 기록에서 지우기`} className="text-label text-ink-3 underline-offset-4 hover:text-ink hover:underline">
          기록에서 지우기
        </button>
      </div>
    </li>
  );
}
