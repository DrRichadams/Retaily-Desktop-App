import {
  PAPER_WIDTH_PROFILES,
  type PrinterPaperWidth,
} from "../../../../../packages/hardware-core/src/index";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]!);
}

export function createDiagnosticTestPrintDocument(
  printerName: string,
  paperWidth: PrinterPaperWidth,
  at: string,
): string {
  const timestamp = new Date(at);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== at) {
    throw new Error("Invalid test-print timestamp.");
  }

  const width = PAPER_WIDTH_PROFILES[paperWidth].nominalWidthMillimeters;
  const safeName = escapeHtml(printerName);
  const printableTime = `${at.slice(0, 10)} ${at.slice(11, 19)} UTC`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Retaily printer test</title>
  <style>
    @page { size: ${width}mm 80mm; margin: 0; }
    * { box-sizing: border-box; }
    html, body { width: ${width}mm; margin: 0; padding: 0; color: #000; background: #fff; }
    body { font: 9pt/1.3 Arial, sans-serif; }
    main { padding: 3mm; overflow-wrap: anywhere; }
    h1 { margin: 0 0 2mm; font-size: 15pt; }
    h2 { margin: 0 0 4mm; font-size: 12pt; letter-spacing: .3mm; }
    p { margin: 1.6mm 0; }
    .rule { border-top: 1px dashed #000; margin: 3mm 0; }
    .end { margin-top: 4mm; font-weight: bold; }
  </style>
</head>
<body>
  <main>
    <h1>Retaily</h1>
    <h2>TEST PRINT</h2>
    <div class="rule"></div>
    <p><strong>Printer:</strong> ${safeName}</p>
    <p><strong>Paper width:</strong> ${paperWidth}</p>
    <p><strong>Date/time:</strong> ${printableTime}</p>
    <div class="rule"></div>
    <p>Diagnostic page for the configured printer queue.</p>
    <p class="end">--- END OF TEST PRINT ---</p>
  </main>
</body>
</html>`;
}
