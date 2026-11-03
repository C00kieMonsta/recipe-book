import { splitTvac, type LedgerVatLine, type VatRate } from "@packages/types";

export interface LedgerVatFormValues {
  vatRate: VatRate;
  tvac: string;
  htva: string;
  tva: string;
  vatLines: LedgerVatLine[];
}

function amount(value: string): number {
  const parsed = Number.parseFloat(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

function display(value: number): string {
  return value === 0 ? "" : String(Math.abs(value));
}

export function vatValuesAfterPrestationChange<T extends LedgerVatFormValues>(values: T, rate: VatRate | undefined): T {
  if (rate === undefined || values.vatLines.length > 0) return values;
  if (!values.tvac && !values.htva) return { ...values, vatRate: rate };
  const { htva, vatAmount } = splitTvac(amount(values.tvac), rate);
  return { ...values, vatRate: rate, htva: display(htva), tva: display(vatAmount) };
}
