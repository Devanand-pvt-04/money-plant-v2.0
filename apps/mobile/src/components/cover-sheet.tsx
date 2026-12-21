import { BudgetSheet } from './budget-sheet';
import { formatHome as rupees, formatMonth } from './format';
import { capCover, coverNames, type CoverOption } from '@/lib/budgets';

/**
 * BUD-6 (decision 0056): how much of a sub-category's overspend to cover
 * from its siblings. Starts at the most it can cover, which can be lowered.
 * `onCover` gets the cover cut to the amount chosen, and whether it was cut.
 */
export function CoverSheet({ option, onClose, onCover }: { option: CoverOption | null; onClose: () => void; onCover: (option: CoverOption, cut: boolean) => void }) {
  const month = option ? formatMonth(option.month).split(' ')[0] : '';
  return (
    <BudgetSheet
      visible={option !== null}
      title={option ? `Cover ${option.category.name}` : ''}
      note={
        option
          ? `${rupees(option.over)} over. Up to ${rupees(option.total)} can come from ${coverNames(option)}. Moves ${month}'s budget only; other months stay as they are.`
          : undefined
      }
      value={option?.total ?? null}
      max={option?.total}
      saveLabel="Cover"
      onSave={(amount) => {
        if (!option || amount === null) return;
        onClose();
        onCover(capCover(option, amount), amount < option.total);
      }}
      onClose={onClose}
    />
  );
}
