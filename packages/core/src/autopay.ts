import { isBalanceScheme, type DepositKind } from './deposit';
import { FLOW_TOLERANCE, isFundPayee } from './fund';
import type { Paise } from './money';

/** An open deposit an autopay could pay into. */
export interface AutopayDeposit {
  accountId: string;
  kind: DepositKind;
  /** The RD instalment; any amount for PPF and the like. */
  amount: Paise;
  /** Part of the payee name on its instalment debits, if the user gave one. */
  payee: string | null;
  paidFromAccountId: string | null;
}

/** A fund with a SIP an autopay could pay into. */
export interface AutopayFund {
  accountId: string;
  sipPaise: Paise | null;
  amc: string | null;
}

const holds = (name: string, part: string | null) => !!part?.trim() && name.toUpperCase().includes(part.trim().toUpperCase());

/**
 * Decision 0042: the investment an autopay pays into, from its payee and
 * amount, or null when none or more than one fits.
 * - An RD: its payee is part of the autopay's payee and the amounts are equal,
 *   or it has no payee, is paid from the same account and the amounts are equal.
 * - PPF, NSC, KVP or Sukanya Samriddhi: its payee is part of the autopay's payee.
 * - A fund: the SIP amount within ₹1 and a fund payee, as SIP debits match (NW-3).
 * A deposit named by its payee wins over a guess by amount alone.
 */
export function autopayTarget(
  autopay: { payee: string | null; amount: Paise; accountId: string | null },
  deposits: readonly AutopayDeposit[],
  funds: readonly AutopayFund[],
): string | null {
  const payee = autopay.payee?.trim() ?? '';
  if (!payee) return null;
  const named: string[] = [];
  const guessed: string[] = [];
  for (const d of deposits) {
    if (d.kind === 'epf' || d.kind === 'fd') continue;
    if (isBalanceScheme(d.kind)) {
      if (holds(payee, d.payee)) named.push(d.accountId);
    } else if (d.amount === autopay.amount) {
      if (holds(payee, d.payee)) named.push(d.accountId);
      else if (!d.payee?.trim() && autopay.accountId !== null && d.paidFromAccountId === autopay.accountId) guessed.push(d.accountId);
    }
  }
  if (named.length > 0) return named.length === 1 ? named[0]! : null;
  for (const f of funds) {
    if (f.sipPaise !== null && Math.abs(f.sipPaise - autopay.amount) <= FLOW_TOLERANCE && isFundPayee(payee, f.amc)) guessed.push(f.accountId);
  }
  return guessed.length === 1 ? guessed[0]! : null;
}
