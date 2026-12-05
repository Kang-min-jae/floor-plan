// 무대(3D·평면) 왼쪽 위(보기 전환 아래)에 붙는 역할 한 줄 — "이 그림이 무엇인지".
// 왜: 작업 화면 3D(서버가 만든 결과 파일)와 건물 화면 3D(브라우저가 그린 미리보기)를 처음 쓰는 사람이 구분하지 못했다(2026-12-05).
// 자세한 설명은 메뉴 "사용법"에 두고, 여기에는 짧게만.
export function StageNote({ title, detail }: { title: string; detail: string }) {
  return (
    <p className="pointer-events-none absolute top-14 left-3 z-10 hidden max-w-72 bg-surface/85 px-2.5 py-1.5 sm:block text-label backdrop-blur-sm">
      <span className="font-medium text-ink">{title}</span>
      <span className="block text-ink-3">{detail}</span>
    </p>
  );
}
