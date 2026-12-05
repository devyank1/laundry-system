import { downloadDataUrl } from "./download";

export async function exportFloorPlanPNG(svg: SVGSVGElement, filename = "planta-2d.png"): Promise<void> {
  const dataUrl = await svgToPngDataUrl(svg);
  downloadDataUrl(dataUrl, filename);
}

// Folha A3 (cabe numa A4 quando impressa "ajustar à página"). A planta
// costuma ser mais alta que larga (legenda e circuitos embaixo do desenho):
// a orientação da folha segue o formato do desenho, para ele ocupar a
// folha inteira em vez de encolher numa A4 deitada.
const A3 = { short: 297, long: 420 };
const PDF_MARGIN = 10;
const PDF_HEADER = 14;
const TARGET_DPI = 300;
const MAX_PIXELS = 16_000_000; // limite de canvas do Safari no celular
const MIN_RASTER_SCALE = 3;

export interface PdfPlacement {
  orientation: "portrait" | "landscape";
  pageW: number;
  pageH: number;
  /** linha de base do cabeçalho (nome, área, data) */
  headerY: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function planPdfPlacement(svgW: number, svgH: number): PdfPlacement {
  const fit = (pageW: number, pageH: number) => {
    const maxW = pageW - PDF_MARGIN * 2;
    const maxH = pageH - PDF_MARGIN * 2 - PDF_HEADER;
    const s = Math.min(maxW / svgW, maxH / svgH);
    return { s, w: svgW * s, h: svgH * s, maxW };
  };
  const portrait = fit(A3.short, A3.long);
  const landscape = fit(A3.long, A3.short);
  const usePortrait = portrait.s >= landscape.s;
  const pageW = usePortrait ? A3.short : A3.long;
  const pageH = usePortrait ? A3.long : A3.short;
  const f = usePortrait ? portrait : landscape;
  const headerY = PDF_MARGIN + 5;
  return {
    orientation: usePortrait ? "portrait" : "landscape",
    pageW,
    pageH,
    headerY,
    x: PDF_MARGIN + (f.maxW - f.w) / 2,
    y: PDF_MARGIN + PDF_HEADER,
    w: f.w,
    h: f.h,
  };
}

/** Quantos pixels por unidade do SVG para a imagem sair nítida impressa com printedWidthMm de largura. */
export function rasterScale(svgW: number, svgH: number, printedWidthMm: number): number {
  const target = ((printedWidthMm / 25.4) * TARGET_DPI) / svgW;
  const cap = Math.sqrt(MAX_PIXELS / (svgW * svgH));
  return Math.min(cap, Math.max(MIN_RASTER_SCALE, target));
}

export async function exportFloorPlanPDF(
  svg: SVGSVGElement,
  meta: { projectName: string; areaM2: number },
  filename = "planta-2d.pdf"
): Promise<void> {
  const { jsPDF } = await import("jspdf");
  const viewBox = svg.viewBox.baseVal;
  const svgW = viewBox.width || svg.clientWidth;
  const svgH = viewBox.height || svg.clientHeight;
  const p = planPdfPlacement(svgW, svgH);
  const pngDataUrl = await svgToPngDataUrl(svg, rasterScale(svgW, svgH, p.w));
  const doc = new jsPDF({ orientation: p.orientation, unit: "mm", format: "a3" });

  doc.setFontSize(12);
  doc.text(meta.projectName, PDF_MARGIN, p.headerY);
  doc.setFontSize(9);
  doc.text(
    `Área: ${meta.areaM2.toFixed(2)} m² — Gerado em ${new Date().toLocaleDateString("pt-BR")}`,
    p.pageW - PDF_MARGIN,
    p.headerY,
    { align: "right" }
  );

  doc.addImage(pngDataUrl, "PNG", p.x, p.y, p.w, p.h, undefined, "FAST");
  doc.save(filename);
}

function svgToPngDataUrl(svg: SVGSVGElement, pixelRatio = MIN_RASTER_SCALE): Promise<string> {
  return new Promise((resolve, reject) => {
    const viewBox = svg.viewBox.baseVal;
    const baseWidth = viewBox.width || svg.clientWidth;
    const baseHeight = viewBox.height || svg.clientHeight;
    const targetWidth = Math.round(baseWidth * pixelRatio);
    const targetHeight = Math.round(baseHeight * pixelRatio);

    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("width", String(targetWidth));
    clone.setAttribute("height", String(targetHeight));

    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(clone);
    const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);

    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas 2D context indisponível."));
        return;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Falha ao converter SVG em imagem."));
    };
    img.src = url;
  });
}
