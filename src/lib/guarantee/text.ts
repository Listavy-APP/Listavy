/**
 * Garantía Listavy de 30 días. Adopted by Fabian, 2026-12-26, published as written. Do not reword here.
 * Claims run through the existing dispute flow. No money logic lives in this text.
 */
export const GUARANTEE_TEXT =
  "Garantía Listavy de 30 días — Todo trabajo reservado y pagado a través de Listavy tiene garantía de 30 días sobre la mano de obra: si el mismo problema vuelve dentro de los 30 días siguientes a la terminación del trabajo, enviamos al profesional a corregirlo sin costo de mano de obra. Qué cubre: la mano de obra del trabajo realizado, cuando el mismo problema reaparece; los materiales que el profesional haya suministrado, si fallan por defecto o mala instalación. Qué no cubre: problemas nuevos o distintos; daños por mal uso, intervención de terceros, apagones o variaciones de voltaje; trabajos acordados o pagados fuera de Listavy. Cómo usarla: escríbenos desde la app o por WhatsApp dentro de los 30 días, con fotos o un video corto del problema; revisamos el caso en un máximo de 2 días laborables y coordinamos la visita de corrección; si no podemos corregirlo, te devolvemos la mano de obra pagada por ese trabajo.";

/**
 * Splits the text before each section label, so each part renders as its own paragraph.
 * The parts join back to GUARANTEE_TEXT exactly: no words are added or removed.
 */
export function guaranteeParts(text: string = GUARANTEE_TEXT): string[] {
  return text.split(/(?= (?:Qué cubre|Qué no cubre|Cómo usarla):)/).map((p) => p.trim());
}
