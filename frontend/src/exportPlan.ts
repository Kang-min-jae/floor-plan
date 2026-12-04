// 변경 내역 도면 내보내기 — 지금 보이는 평면(SVG, 바뀐 곳 표시 포함)과 바뀐 내용 목록을 그림(PNG)이나 인쇄(PDF로 저장)로.
// 평면 SVG는 색을 CSS 변수(var(--color-wall) 등)로 칠해서 그대로 떼어 내면 색이 사라진다 → 지금 화면에서 계산된 색으로 바꿔 넣는다.
// 서버 .dxf에 변경 표시를 넣는 것은 백엔드 일이라 여기서는 화면 그림으로만 만든다.

/** 디자인 값(tokens·site-theme)을 지금 화면에서 계산된 실제 값으로 — 내보낸 그림도 화면과 같은 색·글꼴 */
const tok = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const ink = () => tok("--color-ink") || getComputedStyle(document.body).color;

/** SVG를 복제해 CSS 변수·글꼴을 실제 값으로 바꾼 문자열 */
export function inlineSvg(svg: SVGSVGElement): string {
  const css = getComputedStyle(svg);
  const resolve = (v: string) => v.replace(/var\((--[\w-]+)\)/g, (_, name: string) => css.getPropertyValue(name).trim() || ink());
  const clone = svg.cloneNode(true) as SVGSVGElement;
  // 원본 겹쳐 보기 그림(blob 주소)은 떼어 낸 SVG에서 열리지 않는다 — 변경 내역 도면에는 인식 결과만 담는다
  clone.querySelectorAll("image").forEach((el) => el.remove());
  const all = [clone, ...Array.from(clone.querySelectorAll<SVGElement>("*"))];
  for (const el of all) {
    for (const a of Array.from(el.attributes)) if (a.value.includes("var(")) el.setAttribute(a.name, resolve(a.value));
    const st = el.getAttribute("style");
    if (st && st.includes("var(")) el.setAttribute("style", resolve(st));
  }
  const vb = svg.viewBox.baseVal;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(Math.round(vb.width)));
  clone.setAttribute("height", String(Math.round(vb.height)));
  clone.removeAttribute("class");
  return new XMLSerializer().serializeToString(clone);
}

function svgImage(svg: SVGSVGElement): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([inlineSvg(svg)], { type: "image/svg+xml" }));
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); ok(img); };
    img.onerror = () => { URL.revokeObjectURL(url); fail(new Error("svg_render_failed")); };
    img.src = url;
  });
}

/** 평면 + 제목 + 목록을 PNG로 내려받는다(가로 1600px) */
export async function downloadPlanPng(svg: SVGSVGElement, title: string, lines: string[], filename: string) {
  const img = await svgImage(svg);
  const W = 1600, pad = 48, font = tok("--font-sans") || "sans-serif";
  const planH = Math.round((W - pad * 2) * (img.height / img.width));
  const lineH = 30, listH = lines.length * lineH + (lines.length ? 40 : 0);
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = pad + 60 + planH + listH + pad;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = tok("--color-surface"); ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = ink(); ctx.font = `600 30px ${font}`; ctx.fillText(title, pad, pad + 30);
  ctx.drawImage(img, pad, pad + 60, W - pad * 2, planH);
  ctx.font = `20px ${font}`; ctx.fillStyle = tok("--color-ink-2");
  lines.forEach((l, i) => ctx.fillText(l, pad, pad + 60 + planH + 40 + i * lineH));
  const blob = await new Promise<Blob | null>((ok) => cv.toBlob(ok, "image/png"));
  if (!blob) throw new Error("png_failed");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// 인쇄 창은 사이트 CSS가 없는 빈 문서라 값을 계산해 넣는다(종이 기준 단위 pt·mm)
const printCss = () =>
  `body{font-family:${tok("--font-sans")};margin:0;color:${ink()}}h1{font-size:14pt;font-weight:600;margin:0 0 4mm}` +
  `svg{width:100%;height:auto;max-height:70vh}ul{font-size:10pt;color:${tok("--color-ink-2")};padding-left:5mm}@page{size:A4 landscape;margin:12mm}`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 인쇄용 창을 열어 인쇄 창을 띄운다 — 인쇄 창에서 "PDF로 저장"을 고르면 PDF가 된다 */
export function printPlan(svg: SVGSVGElement, title: string, lines: string[]) {
  const w = window.open("", "_blank", "width=1000,height=800");
  if (!w) return false; // 팝업이 막힘
  w.document.write(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${printCss()}</style></head>
<body><h1>${esc(title)}</h1>${inlineSvg(svg)}<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
<script>window.onload=()=>{window.print()}</script></body></html>`);
  w.document.close();
  return true;
}
