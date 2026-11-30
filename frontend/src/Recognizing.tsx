// 인식 중 화면 — 올린 도면을 보여 주고, 서버가 지금 어느 단계인지와 걸린 시간을 있는 그대로 보여 준다.
//
// 왜: 전에는 진행 막대가 15% → 60%로만 바뀌어서(서버는 퍼센트를 주지 않는다) 실제 모델처럼 오래 걸리면 멈춘 것처럼 보였다.
// 서버가 알려 주는 것은 status(queued → running → succeeded/failed)뿐이라 그 단계만 표시하고, 퍼센트는 지어내지 않는다.
// 이 화면을 닫아도 서버의 작업은 계속된다 — 주소(#job-…)나 내 기록에서 다시 열면 된다.
import { useEffect, useState } from "react";
import { cx } from "@design";
import type { Job } from "./api";
import { useSourceImage } from "./sourceImages";

/** 오래 걸린다고 느낄 즈음(초) 안내를 덧붙인다 */
const SLOW_SEC = 45;

type Step = { key: string; label: string; done: boolean; active: boolean };

function steps(job: Job | null): Step[] {
  const queued = !job || job.status === "queued";
  const running = job?.status === "running";
  return [
    { key: "up", label: "도면 올림", done: true, active: false },
    { key: "wait", label: "차례 기다리는 중", done: running, active: queued },
    { key: "run", label: "벽·문·창 인식하고 3D·.dxf 만드는 중", done: false, active: running },
    { key: "open", label: "결과 열기", done: false, active: false },
  ];
}

/** 걸린 시간: 서버가 작업을 만든 시각부터. 컴퓨터 시계가 어긋나 음수·비정상이면 이 화면을 연 때부터 센다 */
function useElapsed(createdAt: string | undefined) {
  const [opened] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const server = createdAt ? Date.parse(createdAt) : NaN;
  const from = Number.isFinite(server) && server <= now && now - server < 6 * 3600_000 ? server : opened;
  return Math.max(0, Math.floor((now - from) / 1000));
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function Recognizing({ jobId, job }: { jobId: string; job: Job | null }) {
  const { img } = useSourceImage(jobId);
  const sec = useElapsed(job?.created_at);
  const list = steps(job);
  const now = list.find((s) => s.active);

  return (
    <div className="grid gap-10 lg:grid-cols-12">
      <div className="lg:col-span-5">
        <p className="eyebrow mb-3">인식 중</p>
        <h1 className="font-display text-display-sm tracking-display break-all">{job?.input.filename ?? "도면"}을 읽고 있어요</h1>

        <ol className="mt-8 border-t border-line" aria-label="처리 단계">
          {list.map((s) => (
            <li key={s.key} className="flex items-center gap-3 border-b border-line py-3" aria-current={s.active ? "step" : undefined}>
              <span aria-hidden className={cx(
                "grid size-5 shrink-0 place-items-center rounded-full text-label",
                s.done ? "bg-ink text-bg" : s.active ? "border-2 border-ink" : "border border-line-strong",
              )}>
                {s.done ? "✓" : s.active ? <span className="size-1.5 animate-pulse rounded-full bg-ink" /> : null}
              </span>
              <span className={cx("flex-1 text-body-sm", s.done ? "text-ink-2" : s.active ? "font-medium text-ink" : "text-ink-3")}>{s.label}</span>
              {s.active ? <span className="text-label tabular-nums text-ink-3">{clock(sec)}</span> : null}
              <span className="sr-only">{s.done ? "완료" : s.active ? "진행 중" : "대기"}</span>
            </li>
          ))}
        </ol>

        {/* 화면낭독기: 단계가 바뀔 때만 읽는다(초가 바뀔 때마다 읽지 않게 시간은 넣지 않는다) */}
        <p role="status" className="sr-only">{now?.label}</p>

        <p className="mt-6 text-body-sm text-ink-2">
          이 화면을 닫아도 작업은 서버에서 계속돼요. 이 주소나 <a href="#history" className="underline underline-offset-4 hover:text-ink">내 기록</a>에서 다시 열 수 있어요.
        </p>
        {sec >= SLOW_SEC ? (
          <p className="mt-3 text-body-sm text-ink-2">
            {job?.status === "queued" ? "서버가 앞서 올라온 도면을 먼저 처리하고 있어서 기다리고 있어요." : "도면이 크거나 복잡하면 시간이 더 걸려요."}
          </p>
        ) : null}
      </div>

      {img ? (
        <figure className="lg:col-span-7">
          <div className="relative overflow-hidden bg-surface p-3">
            <img src={img.url} alt={`올린 도면 ${img.name}`} className="mx-auto block max-h-[28rem] w-auto object-contain" />
            {/* 훑는 선 — 꾸밈이라 화면낭독기에는 숨긴다. 움직임 줄이기면 한 번만 */}
            <span aria-hidden className="pointer-events-none absolute inset-x-0 h-0.5 animate-scan bg-accent/60 shadow-[0_0_12px_var(--color-accent)]" />
          </div>
          <figcaption className="mt-2 text-label tabular-nums text-ink-3">올린 도면 · {img.width} × {img.height} px</figcaption>
        </figure>
      ) : null}
    </div>
  );
}
