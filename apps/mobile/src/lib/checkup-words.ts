import { CHECKUP_AIMS, type Checkup, type Move, type StepKey } from '@money-plant/core';
import { formatDate, formatMonth, formatSummary } from '@/components/format';

/**
 * NW-8 (decision 0065): the check-up's words. Every number comes from the
 * phone's sums; nothing here comes from a model.
 */

const money = (amount: number) => formatSummary(amount);
const pct = (share: number) => `${Math.round(share * 100)}%`;
const monthsText = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return `${r} ${r === 1 ? 'month' : 'months'}`;
};

export const STEP_TITLES: Record<StepKey, string> = {
  bills: 'Bills covered',
  safety: 'Safety net',
  debt: 'Debt under control',
  spending: 'Spending in plan',
  growing: 'Growing',
};

/** The headline while the user is on a step. */
export const STEP_GOALS: Record<StepKey, string> = {
  bills: 'Cover the next 30 days of bills',
  safety: 'Build your safety net',
  debt: 'Get debt under control',
  spending: 'Bring spending into plan',
  growing: 'Grow what you keep',
};

/** One line under each step on the ladder. */
export function stepLine(step: StepKey, c: Checkup): string {
  switch (step) {
    case 'bills': {
      const b = c.bills;
      if (!b) return 'Pick your spending accounts in Safe to spend to see this.';
      if (b.items.length === 0) return `No bills found in the next 30 days. ${money(b.money)} in spending accounts.`;
      return b.shortOn
        ? `${money(b.due)} due in 30 days, ${money(b.money)} in spending accounts. Short from ${formatDate(b.shortOn)}.`
        : `${money(b.due)} due in 30 days, ${money(b.money)} in spending accounts.`;
    }
    case 'safety': {
      const s = c.safety;
      if (!s) return 'Spend with the app for a month to see this.';
      return s.done ? `${money(s.ready)} ready, over your ${money(s.target)} target.` : `${money(s.ready)} of ${money(s.target)} · ${monthsText(s.monthsOnEssentials)} of essentials`;
    }
    case 'debt': {
      const d = c.debt;
      const parts: string[] = [];
      if (d.cards.length > 0) {
        const worst = d.cards.reduce((a, b) => (b.use > a.use ? b : a));
        const overdue = d.cards.some((x) => x.overdue);
        parts.push(overdue ? 'A card bill is overdue' : d.cards.length === 1 ? `Card ${pct(worst.use)} used` : `Cards up to ${pct(worst.use)} used`);
      }
      if (d.loans.length > 0) parts.push(d.debtShare !== null ? `EMIs ${pct(d.debtShare)} of income` : `${d.loans.length === 1 ? '1 loan' : `${d.loans.length} loans`}`);
      else if (d.cards.length > 0) parts.push('no EMIs');
      if (d.owedToYou.length > 0) parts.push(`friends owe you ${money(d.owedToYou.reduce((s, o) => s + o.amount, 0))}`);
      return parts.length > 0 ? `${parts.join('. ').replace(/^./, (x) => x.toUpperCase())}.` : 'No cards with a limit and no loans.';
    }
    case 'spending': {
      const s = c.spending;
      if (s.noBudgets) return 'No budgets yet. Set them from what you usually spend.';
      const parts = [s.overAgain.length === 0 ? 'No budget over two months running' : `${s.overAgain.length} ${s.overAgain.length === 1 ? 'budget' : 'budgets'} over again`];
      if (s.subscriptions.count > 0) parts.push(`${money(s.subscriptions.yearly)} a year on subscriptions`);
      if (s.charges > 0) parts.push(`${money(s.charges)} bank charges this quarter`);
      return `${parts.join(' · ')}.`;
    }
    case 'growing': {
      const g = c.growing;
      if (!g.hasData) return 'File your income under an income category to see this.';
      const parts = [`${pct(g.keptShare!)} of income kept`];
      if (g.goalsBehind.length > 0) parts.push(`${g.goalsBehind.length} ${g.goalsBehind.length === 1 ? 'goal' : 'goals'} behind`);
      if (g.missed.length > 0) parts.push(`${g.missed.length} missed ${g.missed.length === 1 ? 'payment' : 'payments'}`);
      if (g.idle > 0) parts.push(`${money(g.idle)} idle`);
      return `${parts.join(' · ')}.`;
    }
  }
}

/** The hero's line for the step the user is on. */
export function stepGap(step: StepKey, c: Checkup): string {
  switch (step) {
    case 'safety': {
      const s = c.safety!;
      const when = s.by && s.monthsToGo ? ` · ${formatMonth(s.by.slice(0, 7))}` : '';
      return `${money(s.gap)} to go${when}`;
    }
    case 'bills':
      return c.bills?.shortOn ? `${money(c.bills.due - c.bills.money)} short by ${formatDate(c.bills.shortOn)}` : '';
    default:
      return stepLine(step, c);
  }
}

export interface MoveText {
  text: string;
  /** Where the move's button goes, or what it does. */
  action: 'safety' | 'budget' | 'budgets' | 'card' | 'worth' | 'person' | 'goals' | 'review' | 'safe';
}

export function moveText(m: Move): MoveText {
  switch (m.kind) {
    case 'bills':
      return { text: `Bills need ${money(m.amount)} more than your spending accounts hold by ${formatDate(m.shortOn)}.`, action: 'safe' };
    case 'safety':
      return { text: m.monthly ? `Put ${money(m.monthly)} a month into your safety net. ${money(m.gap)} to go.` : `Your safety net is ${money(m.gap)} short.`, action: 'safety' };
    case 'budget':
      return { text: `${m.name} went over ${m.months} months running. Set it to ${money(m.usual)}?`, action: 'budget' };
    case 'set_budgets':
      return { text: 'Set budgets from what you usually spend.', action: 'budgets' };
    case 'card':
      return { text: `Pay ${money(m.amount)} on ${m.name}${m.before ? ` before ${formatDate(m.before)}` : ''} to get under ${pct(CHECKUP_AIMS.cardUse)} use.`, action: 'card' };
    case 'card_overdue':
      return { text: `The ${m.name} bill is past its due date. Pay it to stop late fees.`, action: 'card' };
    case 'subscriptions':
      return { text: `${m.count} ${m.count === 1 ? 'subscription costs' : 'subscriptions cost'} ${money(m.yearly)} a year. Still using them?`, action: 'worth' };
    case 'friend':
      return { text: `${m.name} has owed you ${money(m.amount)} for over two months.`, action: 'person' };
    case 'goal':
      return { text: `${m.name} is behind. ${money(m.monthly)} a month gets it back on track.`, action: 'goals' };
    case 'review':
      return { text: `${m.pending} ${m.pending === 1 ? 'entry waits' : 'entries wait'} in Review. Filing them makes these numbers right.`, action: 'review' };
  }
}

export { money as checkupMoney, pct as checkupPct, monthsText };
