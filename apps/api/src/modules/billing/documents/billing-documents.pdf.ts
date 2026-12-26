import PDFDocument from 'pdfkit';
import {
  BILLING_BLOCKED_BUYER_DISPLAY_NAME,
  getInventoryUnitOfMeasureLabelForQuantity,
  type BillingDocumentInstallationBreakdown,
  type BillingDocumentResponse,
  type BillingDocumentStatus,
} from '@iwana/shared';
import {
  drawBrandHeader,
  drawBrandFooter,
  registerBrandFonts,
  PDF_FONT,
} from '../../../common/pdf/pdf-branding';
import { withoutInventoryCosts } from '../installation/billing-installation-breakdown.read';
import { formatLedgerMoney } from '../statement/billing-statement-ledger.pdf';

const PAGE_TITLE = 'Factura';

/** Leyenda visible mientras no exista facturación electrónica (decisión del 2026-11-14). */
export const BILLING_INVOICE_NOT_DIAN_LEGEND =
  'Documento sin validez como factura electrónica DIAN';

/** Estado visible de la factura, en femenino y sin claves internas. */
export const BILLING_INVOICE_STATUS_LABELS: Record<BillingDocumentStatus, string> = {
  BORRADOR: 'Borrador',
  EMITIDO: 'Emitida',
  ANULADO: 'Anulada',
  IMPORTADO: 'Importada de otro sistema',
};

/** Encabezado de marca con la leyenda DIAN debajo, en cada página. */
function drawInvoiceHeader(pdf: PDFKit.PDFDocument): void {
  pdf.y = drawBrandHeader(pdf, pdf.page.width, 48, PAGE_TITLE);
  pdf.font(PDF_FONT.regular).fontSize(8).text(BILLING_INVOICE_NOT_DIAN_LEGEND, { align: 'right' });
  pdf.moveDown(0.5);
}

/** `true` si hubo que pasar a otra página. */
function ensureRoom(pdf: PDFKit.PDFDocument, height: number): boolean {
  if (pdf.y + height <= pdf.page.height - pdf.page.margins.bottom) return false;
  pdf.addPage();
  drawInvoiceHeader(pdf);
  pdf.font(PDF_FONT.regular).fontSize(9);
  return true;
}

/** Columnas de valores del desglose; la descripción ocupa el resto del ancho. */
const INSTALLATION_VALUE_WIDTH = 88;
const INSTALLATION_COLUMN_GAP = 8;

type InstallationRow = [string, string, string, string];

const INSTALLATION_COLUMN_TITLES: InstallationRow = [
  'Material o equipo',
  'Cantidad',
  'Valor unitario',
  'Valor total',
];

/** Fila con las columnas alineadas; la descripción baja de línea y define el alto. */
function drawInstallationRow(pdf: PDFKit.PDFDocument, left: number, row: InstallationRow): void {
  const [description, ...values] = row;
  const right = pdf.page.width - pdf.page.margins.right;
  const valuesLeft = right - values.length * INSTALLATION_VALUE_WIDTH;
  const width = valuesLeft - left;
  if (ensureRoom(pdf, pdf.heightOfString(description, { width }))) {
    drawInstallationRow(pdf, left, INSTALLATION_COLUMN_TITLES);
    pdf.moveDown(0.3);
  }
  const top = pdf.y;
  values.forEach((value, index) => {
    pdf.text(value, valuesLeft + index * INSTALLATION_VALUE_WIDTH + INSTALLATION_COLUMN_GAP, top, {
      width: INSTALLATION_VALUE_WIDTH - INSTALLATION_COLUMN_GAP,
      align: 'right',
    });
  });
  pdf.text(description, left, top, { width });
}

/** «60 metros», «1 unidad»; «UND» es la unidad de respaldo del cálculo. */
function installationQuantity(quantity: string, code: string): string {
  const amount = Number(quantity);
  const unit = getInventoryUnitOfMeasureLabelForQuantity(
    amount,
    code === 'UND' || !code ? 'UNIT' : code,
  );
  return `${amount.toLocaleString('es-CO', { maximumFractionDigits: 2 })} ${unit}`;
}

const installationMoney = (value: string | null): string =>
  value === null ? 'Valor no disponible' : formatLedgerMoney(value);

/**
 * Valor real de la instalación (spec MOD14 2026-11-13 R3, R4): informativo, fuera de los totales.
 * Los equipos en comodato se marcan «En comodato»; sus seriales solo si la vista los entregó.
 */
function drawInstallationBreakdown(
  pdf: PDFKit.PDFDocument,
  breakdown: BillingDocumentInstallationBreakdown,
): void {
  ensureRoom(pdf, 80);
  const left = pdf.x;
  pdf.moveDown();
  pdf.font(PDF_FONT.regular).fontSize(12);
  pdf.text('Valor real de la instalación (informativo, no se cobra)');
  pdf.fontSize(9);
  const orders = breakdown.executionOrders.map((order) => order.executionOrderNumber).join(', ');
  if (orders) pdf.text(`Orden de trabajo: ${orders}`);
  pdf.moveDown(0.3);
  drawInstallationRow(pdf, left, INSTALLATION_COLUMN_TITLES);
  for (const item of breakdown.items) {
    pdf.moveDown(0.3);
    drawInstallationRow(pdf, left, [
      [
        item.description,
        ...(item.isLoan ? ['En comodato'] : []),
        ...(item.serialNumbers.length ? [`Seriales: ${item.serialNumbers.join(', ')}`] : []),
      ].join('\n'),
      installationQuantity(item.quantity, item.unitOfMeasure),
      installationMoney(item.unitReferenceValue),
      installationMoney(item.referenceValue),
    ]);
  }
  // Totales, notas y la leyenda final: sin sitio, pdfkit saltaría solo y sin encabezado.
  ensureRoom(pdf, 100);
  pdf.moveDown(0.5);
  pdf.fontSize(10);
  // Sin ningún ítem valorado, un 0.00 se leería como que la instalación no vale nada.
  const hasRealValue = breakdown.items.some((item) => item.referenceValue !== null);
  if (hasRealValue)
    pdf.text(`Valor real de la instalación: ${formatLedgerMoney(breakdown.realValue)}`, {
      align: 'right',
    });
  pdf.text(`Valor cobrado por la instalación: ${formatLedgerMoney(breakdown.chargedValue)}`, {
    align: 'right',
  });
  pdf.fontSize(8);
  if (hasRealValue && breakdown.itemsWithoutValue > 0)
    pdf.text(`${breakdown.itemsWithoutValue} ítem(s) sin valor disponible no suman.`);
  if (breakdown.items.some((item) => item.isLoan))
    pdf.text('Los equipos en comodato se entregan en préstamo y se devuelven.');
}

/** Renderiza la factura interna sin enviar ni incluir datos que la vista haya ocultado. */
export async function renderBillingDocumentPdf(
  document: BillingDocumentResponse & {
    periodStart?: string | null;
    periodEnd?: string | null;
    coveredStart?: string | null;
  },
): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: 'LETTER',
    margins: { top: 48, right: 48, bottom: 48, left: 48 },
    bufferPages: true,
  });
  const chunks: Buffer[] = [];
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
  const complete = new Promise<Buffer>((resolve, reject) => {
    pdf.once('end', () => resolve(Buffer.concat(chunks)));
    pdf.once('error', reject);
  });

  pdf.info.Title = `Factura ${document.number ?? document.id}`;
  registerBrandFonts(pdf);
  drawInvoiceHeader(pdf);
  pdf.font(PDF_FONT.regular);
  pdf.fontSize(11).text(`Número: ${document.number ?? 'Sin número'}`);
  pdf.text(`Fecha de emisión: ${document.issueDate ?? 'Pendiente'}`);
  pdf.text(`Vencimiento: ${document.dueDate}`);
  pdf.text(`Estado: ${BILLING_INVOICE_STATUS_LABELS[document.status] ?? 'Sin estado'}`);
  pdf.text(
    `Periodo: ${document.periodStart ?? 'Pendiente'} a ${document.periodEnd ?? 'Pendiente'}`,
  );
  if (document.coveredStart) pdf.text(`Inicio de cobertura: ${document.coveredStart}`);
  pdf.moveDown();
  pdf.fontSize(12).text('Cliente');
  pdf.fontSize(10).text(document.buyerSnapshot?.displayName ?? BILLING_BLOCKED_BUYER_DISPLAY_NAME);
  if (document.buyerSnapshot?.documentType)
    pdf.text(`Tipo de documento: ${document.buyerSnapshot.documentType}`);
  if (document.buyerSnapshot?.documentNumber)
    pdf.text(`Documento: ${document.buyerSnapshot.documentNumber}`);
  if (document.buyerSnapshot?.address) pdf.text(document.buyerSnapshot.address);
  pdf.moveDown();
  pdf.fontSize(12).text('Emisor');
  pdf.fontSize(10).text(document.issuerSnapshot?.legalName ?? '');
  if (document.issuerSnapshot?.nit) {
    const dv = document.issuerSnapshot.verificationDigit;
    pdf.text(`NIT: ${document.issuerSnapshot.nit}${dv ? `-${dv}` : ''}`);
  }
  pdf.moveDown();
  pdf.fontSize(12).text('Detalle');
  pdf.moveDown(0.5);
  pdf.fontSize(9).text('Concepto                         Base          IVA          Total');
  pdf.moveDown(0.3);
  for (const line of document.lines ?? []) {
    if (pdf.y + 30 > pdf.page.height - pdf.page.margins.bottom) {
      pdf.addPage();
      drawInvoiceHeader(pdf);
      pdf.font(PDF_FONT.regular).fontSize(9);
      pdf.text('Concepto                         Base          IVA          Total');
    }
    pdf.text(
      `${line.description.slice(0, 30).padEnd(32)} ${line.baseAmount.padStart(10)} ${line.taxAmount.padStart(10)} ${line.total.padStart(10)}`,
    );
  }
  if (pdf.y + 110 > pdf.page.height - pdf.page.margins.bottom) {
    pdf.addPage();
    drawInvoiceHeader(pdf);
  }
  pdf.moveDown();
  pdf.fontSize(10).text(`Subtotal: ${document.subtotal}`, { align: 'right' });
  pdf.text(`IVA: ${document.taxTotal}`, { align: 'right' });
  pdf.fontSize(12).text(`Total: ${document.total}`, { align: 'right' });
  // El PDF puede llegar al cliente: nunca lleva costos, tenga el permiso o no quien lo genera.
  if (document.installationBreakdown)
    drawInstallationBreakdown(pdf, withoutInventoryCosts(document.installationBreakdown));
  pdf.moveDown(2);
  pdf.fontSize(9).text(`${BILLING_INVOICE_NOT_DIAN_LEGEND}.`, { align: 'center' });
  drawBrandFooter(pdf, document.number ?? document.id);
  pdf.end();
  return complete;
}
