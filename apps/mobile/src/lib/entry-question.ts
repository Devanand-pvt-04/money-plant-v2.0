import type { EntryAction } from '../../modules/sms-reader';
import { widgetUri } from '../widgets/links';

/**
 * CAP-13 (decision 0059): what an entry's notification asks, the question
 * Review would ask, with at most three buttons (Android's limit). Plain data
 * in, so it is the same with and without AI and can be tested.
 */

export interface EntryFacts {
  id: string;
  kind: 'expense' | 'income' | 'transfer';
  direction: 'debit' | 'credit';
  /** "₹450", formatted in the entry's own currency. */
  amount: string;
  payee: string;
  /** A payment to or from a person (CAT-4). */
  person: boolean;
  /** The category, unless the entry is uncategorised. */
  category: { id: string; name: string } | null;
  /** The category came from the AI. */
  byAi: boolean;
  /** CAT-2's local layers didn't know it: the user's likeliest picks for entries like it, best first. */
  likeliest: readonly { id: string; name: string }[];
}

export interface EntryQuestion {
  title: string;
  text: string;
  tapUri: string;
  actions: EntryAction[];
}

const open = (path: string) => widgetUri(path);

export function entryQuestion(e: EntryFacts): EntryQuestion | null {
  if (e.kind === 'transfer') return null;
  const tapUri = open(`/transaction/${e.id}`);
  const choose = (label: string): EntryAction => ({ label, uri: open(`/transaction/${e.id}?pick=1`) });

  if (e.person) {
    if (e.direction === 'debit') {
      return {
        title: `${e.amount} to ${e.payee}`,
        text: 'What was it?',
        tapUri,
        actions: [
          { label: 'Lent', uri: open(`/item/new?from=${e.id}&kind=loan`) },
          ...(e.kind === 'expense' ? [{ label: 'Split', uri: open(`/split?from=${e.id}`) }] : []),
          { label: 'Spent', answer: 'confirm' },
        ],
      };
    }
    return {
      title: `${e.amount} from ${e.payee}`,
      text: 'What was it?',
      tapUri,
      actions: [
        { label: 'Paid me back', uri: open(`/item/new?from=${e.id}&kind=repayment`) },
        { label: 'I borrowed it', uri: open(`/item/new?from=${e.id}&kind=loan`) },
        { label: 'Looks right', answer: 'confirm' },
      ],
    };
  }

  const where = e.direction === 'debit' ? 'at' : 'from';
  if (e.category) {
    return {
      title: `${e.amount} ${where} ${e.payee}${e.byAi ? ' (AI guess)' : ''}`,
      text: e.byAi ? `${e.category.name}?` : e.category.name,
      tapUri,
      actions: [{ label: 'Looks right', answer: 'confirm' }, choose('Change'), { label: 'Not mine', answer: 'remove' }],
    };
  }
  return {
    title: `${e.amount} ${where} ${e.payee}`,
    text: 'What was it?',
    tapUri,
    actions: [
      ...e.likeliest.slice(0, 2).map((c): EntryAction => ({ label: c.name, answer: 'category', categoryId: c.id })),
      choose('Choose'),
    ],
  };
}

/**
 * HOME-7 (decision 0064): a debit that looks odd asks "Was this you?" instead.
 * "Yes, me" is remembered; "No, get help" opens the rescue.
 */
export function wasThisYouQuestion(e: Pick<EntryFacts, 'id' | 'amount' | 'payee'>, why: string): EntryQuestion {
  const rescue = open(`/rescue/${e.id}`);
  return {
    title: `${e.amount} at ${e.payee}. Was this you?`,
    text: why,
    tapUri: open(`/transaction/${e.id}`),
    actions: [
      { label: 'Yes, me', answer: 'mine' },
      { label: 'No, get help', uri: rescue },
    ],
  };
}

/** HOME-7: after a one-tap "Not mine" on a debit, a way back in case the money really left. */
export function removedQuestion(e: Pick<EntryFacts, 'id' | 'amount' | 'payee'>): EntryQuestion {
  const rescue = open(`/rescue/${e.id}`);
  return {
    title: `Removed ${e.amount} at ${e.payee}`,
    text: 'Didn’t make this payment? Get help getting the money back.',
    tapUri: rescue,
    actions: [{ label: 'Get help', uri: rescue }],
  };
}
