// 메뉴 "사용법" — 처음 쓰는 사람이 화면 두 개(작업 화면 · 건물 화면)의 차이와 순서를 알 수 있게.
// 왜: 3D가 두 군데 있고 오류 표시·숫자가 달라 "무엇이 결과물이고 무엇이 미리보기인지" 헷갈린다는 말을 들었다(2026-12-05).
// 화면 안에는 역할을 짧게만(StageNote) 두고, 자세한 설명은 여기에 모은다.
import type { ReactNode } from "react";
import { SpecList, cx } from "@design";
import { MAX_UPLOAD_MB } from "./api";

const TOC: [string, string][] = [
  ["order", "순서"],
  ["screens", "화면 두 개"],
  ["work", "작업 화면에서 고치기"],
  ["building", "건물 화면에서 쌓기"],
  ["colors", "색 약속"],
  ["errors", "인식 오류와 위험 검토"],
  ["saved", "어디에 남나요"],
  ["faq", "자주 묻는 것"],
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-t`} className="scroll-mt-24 border-t border-line pt-6">
      <h2 id={`${id}-t`} className="font-display text-title-lg tracking-title">{title}</h2>
      <div className="mt-4 space-y-3 text-body-sm text-ink-2">{children}</div>
    </section>
  );
}

const Strong = ({ children }: { children: ReactNode }) => <span className="font-medium text-ink">{children}</span>;

export function HowPage() {
  return (
    <div className="grid gap-12 pt-16 lg:grid-cols-12">
      <div className="min-w-0 lg:col-span-8">
        <p className="eyebrow mb-4">사용법</p>
        <h1 className="font-display text-display tracking-display">도면 한 장에서 건물까지</h1>
        <p className="mt-4 max-w-prose text-body text-ink-2">
          평면도를 올리면 벽·문·창을 하나씩 인식해 3D와 .dxf를 만들어요. 먼저 <Strong>작업 화면</Strong>에서 층마다 잘못 읽은 곳을 고치고,
          층이 여러 개면 <Strong>건물 화면</Strong>에서 쌓아 계단과 위험을 봐요.
        </p>

        <div className="mt-12 space-y-12">
          <Section id="order" title="순서">
            <ol className="grid gap-6 sm:grid-cols-2">
              {[
                ["올리기", "첫 화면에 평면도 이미지를 끌어다 놓아요. 한 장에 평면이 여러 개면 나눠서 따로 올려요."],
                ["기다리기", "인식에 수십 초 걸려요. 서버가 알려 주는 단계와 걸린 시간을 보여 줘요."],
                ["확인하고 고치기", "작업 화면 오른쪽 “03 확인 필요”를 차례로 봐요(키보드 N·P). 잘못 읽은 값은 고치거나 “고치기” 버튼으로 바뀔 내용에 담아요."],
                ["적용하기", "“적용해서 다시 만들기”를 누르면 고친 값으로 3D와 .dxf를 다시 만들어요(리비전 +1). 인식은 다시 하지 않아요."],
                ["받기", "“.dxf 받기”로 벽마다 블록으로 나뉜 도면을 받아 캐드·스케치업에서 열어요. 바뀐 부분은 그림(PNG·PDF)으로도 받아요."],
                ["건물로 보기(층이 여러 개면)", "“건물로 보기 · 위층 추가”로 층을 쌓고, 층고·계단을 넣은 뒤 “위험 검토”를 눌러요."],
              ].map(([t, d], i) => (
                <li key={t} className="border-t border-ink pt-3">
                  <span className="text-label tabular-nums text-ink-3">{String(i + 1).padStart(2, "0")}</span>
                  <p className="mt-1 text-body font-semibold text-ink">{t}</p>
                  <p className="mt-1">{d}</p>
                </li>
              ))}
            </ol>
          </Section>

          <Section id="screens" title="화면 두 개 — 무엇이 다른가요">
            <p>3D가 두 군데 나오지만 하는 일이 달라요. 3D 왼쪽 위에 어느 쪽인지 짧게 적혀 있어요.</p>
            <div className="grid gap-px overflow-hidden bg-line sm:grid-cols-2">
              {[
                ["작업 화면", "한 층을 정확히 고치는 곳", [
                  ["3D", "서버가 만든 결과 파일(.glb) 그대로 — 받게 될 .dxf와 같은 모양"],
                  ["평면", "고친 내용이 적용 전에 바로 보이는 미리보기"],
                  ["고치는 것", "벽 두께·높이·종류, 문·창 폭·위치·높이, 빠진 벽 추가, 잘못 잡은 것 지우기, 실제 크기"],
                  ["남는 곳", "서버 파일. 적용하면 리비전이 올라가고 받는 파일이 바뀌어요"],
                ]],
                ["건물 화면", "층을 모아 건물로 보는 곳", [
                  ["3D", "브라우저가 층 데이터로 그린 미리보기 — 여러 층·바닥·계단·실 이름까지"],
                  ["정하는 것", "층 순서·층고, 층 방향·위치 맞추기, 계단, 건물 용도"],
                  ["검토하는 것", "계단 폭·단높이, 위층 창 추락, 천장 높이처럼 층을 쌓아야 알 수 있는 위험"],
                  ["남는 곳", "화면 주소(#b=…)만. 서버 파일(.dxf)에는 안 들어가요"],
                ]],
              ].map(([name, role, rows]) => (
                <div key={name as string} className="bg-surface p-5">
                  <p className="text-body font-semibold text-ink">{name as string}</p>
                  <p className="text-label text-ink-3">{role as string}</p>
                  <dl className="mt-3 space-y-2">
                    {(rows as [string, string][]).map(([k, v]) => (
                      <div key={k}>
                        <dt className="text-label text-ink-3">{k}</dt>
                        <dd className="text-body-sm text-ink-2">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
            <p>오가는 길: 건물 화면 “02 인식 오류”의 <Strong>이 층 고치러 가기</Strong> → 작업 화면에서 고치고 적용 → <Strong>← 건물로 돌아가기</Strong>.</p>
          </Section>

          <Section id="work" title="작업 화면에서 고치기">
            <ul className="list-disc space-y-2 pl-5">
              <li><Strong>01 실제 크기</Strong> — 도면에 치수가 없으면 외벽 두께로 크기를 추정해요(“추정” 표시). 건물 가로 길이를 알면 m로 넣어 맞춰요. 모든 치수가 함께 바뀌어요.</li>
              <li><Strong>02 고른 요소</Strong> — 3D·평면·목록에서 벽·문·창을 누르면 값을 고칠 수 있어요. 맞게 인식됐으면 “맞아요, 확인했어요”.</li>
              <li><Strong>03 확인 필요</Strong> — 모델이 자신 없어 한 것(노랑)과 값이 이상한 것(빨강 오류)을 요소마다 한 줄로. 벽·문·창으로 걸러 보고, “다음”으로 하나씩 넘겨요.</li>
              <li><Strong>04 위험 검토</Strong> — 이 층만 보는 위험(천장 높이·문 폭·벽 두께). 건물 용도를 고르면 그 기준으로 봐요.</li>
              <li><Strong>고치기 버튼</Strong> — 오류·위험 설명 아래 “고치기 · …”를 누르면 고칠 값을 계산해 바뀔 내용에 담아요. 값이 하나로 정해지는 것만 “확실한 것 모두 담기”에 들어가고, 지우기는 하나씩 골라요. 서버로 바로 보내지 않아요.</li>
              <li><Strong>05 바뀔 내용</Strong> — 담은 수정 목록. 하나씩 되돌리거나 “적용해서 다시 만들기”로 한 번에 보내요.</li>
              <li><Strong>06 바뀐 부분</Strong> — 적용한 뒤 앞 리비전과 비교해 무엇이 바뀌었는지 목록과 평면(초록 테두리)으로 보여 줘요. “변경 내역 도면 받기”로 PNG, “인쇄 · PDF로 저장”으로 PDF.</li>
              <li><Strong>원본 겹쳐 보기</Strong>(평면) — 올린 원본을 반투명하게 겹쳐 인식이 맞는지 비교해요.</li>
            </ul>
          </Section>

          <Section id="building" title="건물 화면에서 쌓기">
            <ul className="list-disc space-y-2 pl-5">
              <li><Strong>층 추가</Strong> — 층마다 도면을 따로 올려요(도면 한 장 = 한 층). 층 순서와 층고를 정해요.</li>
              <li><Strong>방향·위치 맞추기</Strong> — 따로 올린 층은 방향이나 여백이 달라 어긋날 수 있어요. 층마다 회전(90°·5°)·이동(0.5 m) 버튼으로 맞춰요.</li>
              <li><Strong>계단</Strong> — 계단은 아직 인식되지 않아 평면에서 끌어서 그려요. 단 수·오르는 방향을 정하고, 단높이가 기준을 넘으면 “고치기 · N단으로”가 나와요.</li>
              <li><Strong>위험 검토</Strong> — 건물 용도를 고르고 누르면 스캔하며 위험한 곳에 빨간 번호를 달아요. 번호를 누르면 그 층으로 다가가고 이유·기준·근거가 펼쳐져요. 법령 수치는 “법규”, 실무 관례는 “통상 기준”이에요.</li>
            </ul>
          </Section>

          <Section id="colors" title="색 약속 — 2D와 3D가 같아요">
            <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {([
                ["외벽", "bg-(--color-wall-ext)"],
                ["내벽", "bg-(--color-wall)"],
                ["문", "bg-(--color-door)"],
                ["창", "bg-(--color-window)"],
                ["확인 필요 — 모델이 자신 없어 한 것", "border-2 border-dashed border-(--color-review)"],
                ["오류 — 값이 이상한 것(작업 화면)", "border-2 border-(--color-risk)"],
                ["고른 것", "border-2 border-accent"],
                ["바뀐 곳 — 앞 리비전과 비교(작업 화면 평면)", "border-2 border-(--color-changed)"],
              ] as const).map(([t, c]) => (
                <li key={t} className="flex items-center gap-2">
                  <span aria-hidden className={cx("size-3 shrink-0", c)} />
                  {t}
                </li>
              ))}
            </ul>
          </Section>

          <Section id="errors" title="인식 오류와 위험 검토는 달라요">
            <dl className="space-y-3">
              <div>
                <dt className="font-medium text-ink">인식 오류 — 도면을 잘못 읽은 것</dt>
                <dd>벽 밖으로 나간 문, 겹친 벽, 닫히지 않는 외벽, 너무 짧은 벽처럼 인식 결과가 이상한 것이에요. <Strong>작업 화면</Strong>에서 고치고 적용해요. 건물 화면에는 층별 목록(02)으로만 나오고 3D에는 칠하지 않아요.</dd>
              </div>
              <div>
                <dt className="font-medium text-ink">위험 검토 — 건물로서 기준에 못 미치는 것</dt>
                <dd>계단 단높이·폭, 문 폭, 천장 높이, 위층 창 추락처럼 맞게 읽었더라도 안전 기준에 못 미치는 곳이에요. 작업 화면(04)은 이 층만, 건물 화면(01)은 층을 쌓아 계단·위층까지 봐요. 참고용이에요 — 법령 원문으로 확인해 주세요.</dd>
              </div>
            </dl>
            <p>숫자가 다르게 보일 때: 건물 화면 “오류 N”은 <Strong>오류 개수</Strong>(벽 하나에 두 개면 2), 작업 화면 “N개 남음”은 <Strong>확인할 요소 개수</Strong>(노랑 포함, 확인한 것은 빠짐)예요. 작업 화면은 바뀔 내용을 미리 반영해 검사하므로 적용 전에도 줄어들어요.</p>
          </Section>

          <Section id="saved" title="어디에 남나요">
            <ul className="list-disc space-y-2 pl-5">
              <li><Strong>결과 파일</Strong> — 서버에 작업 주소(#job-…)로. 주소를 아는 사람만 열 수 있고, 보관 기간이 지나면 지워져요.</li>
              <li><Strong>건물(층 쌓기·계단·용도)</Strong> — 화면 주소(#b=…)에. 주소를 저장해 두면 다시 열 수 있어요.</li>
              <li><Strong>로그인 안 함</Strong> — 내 기록·원본 겹쳐 보기는 이 브라우저에만. 다른 기기에서는 보이지 않아요.</li>
              <li><Strong>로그인함</Strong> — 올린 도면 원본이 계정의 “내 도면”에 남아 다른 기기에서도 열 수 있어요. 결과(3D·.dxf)는 72시간 뒤 지워지지만 “다시 변환”으로 원본에서 새로 만들어요(고쳐 둔 내용은 넘어가지 않아요).</li>
              <li><Strong>바뀐 부분 비교</Strong> — 적용한 브라우저에만 남아요.</li>
            </ul>
          </Section>

          <Section id="faq" title="자주 묻는 것">
            <dl className="space-y-4">
              {[
                ["평면에서 고쳤는데 3D가 그대로예요", "작업 화면 3D는 서버가 만든 결과라 “적용해서 다시 만들기”를 해야 바뀌어요. 평면은 적용 전에도 바로 보여요."],
                ["3D는 막혀 보이는데 “외벽이 닫히지 않아요”가 떠요", "검사는 3D 모양이 아니라 벽 끝점 좌표로 해요. 사선 벽처럼 인식되지 않은 벽이 있거나, 발코니 칸막이 같은 벽이 외벽으로 분류되면 떠요. 빠진 벽을 추가하거나 종류를 내벽으로 바꿔요."],
                ["건물 화면 3D에는 빨간 곳이 없어요", "건물 화면 3D는 위험 검토 결과만 칠해요. 인식 오류는 오른쪽 “02 인식 오류” 목록에서 보고 작업 화면에서 고쳐요."],
                ["크기가 이상해요", "“01 실제 크기”에 건물 가로 길이(가장 바깥 벽 중심선 사이)를 m로 넣어요."],
                ["로그인해야 하나요?", "아니요. 로그인하지 않아도 올리기·고치기·.dxf 받기는 모두 돼요. 로그인하면 올린 도면이 계정에 남아 다른 기기에서도 열 수 있어요."],
                ["“결과 만료”라고 떠요", "결과는 서버에 72시간만 남아요. 내 도면에서 “다시 변환”을 누르면 남아 있는 원본으로 새로 만들어요."],
                ["바뀐 부분(06)이 안 보여요", "적용한 브라우저에서만 보여요. 다른 기기나 기록을 지운 브라우저에서는 .dxf만 받을 수 있어요."],
              ].map(([q, a]) => (
                <div key={q}>
                  <dt className="font-medium text-ink">{q}</dt>
                  <dd className="mt-0.5">{a}</dd>
                </div>
              ))}
            </dl>
          </Section>
        </div>
      </div>

      <aside className="min-w-0 lg:col-span-4">
        <div className="space-y-10 lg:sticky lg:top-24">
          <nav aria-label="사용법 차례">
            <p className="eyebrow mb-3">차례</p>
            <ol className="space-y-1.5 text-body-sm">
              {TOC.map(([id, t], i) => (
                <li key={id} className="flex gap-3">
                  <span className="w-6 shrink-0 text-label tabular-nums text-ink-3">{String(i + 1).padStart(2, "0")}</span>
                  <a href="#how" onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }); }}
                    className="text-ink-2 underline-offset-4 hover:text-ink hover:underline">{t}</a>
                </li>
              ))}
            </ol>
          </nav>
          <SpecList
            items={[
              { label: "입력", value: "PNG · JPG · BMP · TIFF · WEBP · DXF", note: `${MAX_UPLOAD_MB}MB까지 · DXF 변환은 준비 중` },
              { label: "인식", value: "벽 · 문 · 창 따로" },
              { label: "크기", value: "도면 치수 → 없으면 외벽 두께로 추정", note: "건물 가로 길이를 넣으면 정확해져요" },
              { label: "결과", value: ".dxf (벽별 블록) · .glb · .json" },
              { label: "화면", value: "PC 기준" },
            ]}
          />
        </div>
      </aside>
    </div>
  );
}
