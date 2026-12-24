import { Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import { REVIEW_EARLY_CHOICES, type ReviewEarly } from '@money-plant/core';
import { scheduleMonthReview } from '@/lib/review';
import { setReviewEarly, useReviewEarly } from '@/lib/review-window';
import { Sheet } from './sheet';
import { makeStyles, radius } from './ui';

/** The clock time a review opens, for `hours` early: "Midnight", "11 pm", "10 pm" or "9 pm". */
export function reviewOpensLabel(hours: ReviewEarly): string {
  return hours === 0 ? 'At midnight' : `${12 - hours} pm`;
}

/** One line on when the review opens, for under a row. */
export function reviewTimingText(hours: ReviewEarly): string {
  return hours === 0 ? 'Opens at midnight, with a reminder at 9 am on the 1st' : `Opens at ${12 - hours} pm on the last day`;
}

const detail = (hours: ReviewEarly) =>
  hours === 0 ? 'Reminder at 9 am on the 1st' : hours === 1 ? '1 hour before the month ends' : `${hours} hours before`;

/**
 * BUD-4 (decisions 0043 and 0055): when the month review opens, as a list in
 * a sheet: at midnight, or 1 to 3 hours before the month ends. A tap saves
 * and moves the reminder.
 */
export function ReviewTimingSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const styles = useStyles();
  const early = useReviewEarly();
  return (
    <Sheet visible={visible} onClose={onClose} title="When should the review open?">
      <Text style={styles.meta}>Opening early lets you choose what to carry, or close the month, once your entries are in.</Text>
      <View accessibilityRole="radiogroup">
        {REVIEW_EARLY_CHOICES.map((hours, i) => {
          const on = early === hours;
          return (
            <Pressable
              key={hours}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => {
                if (!on) {
                  setReviewEarly(hours);
                  scheduleMonthReview().catch(() => {});
                }
                onClose();
              }}
              style={({ pressed }) => [styles.option, i > 0 && !on && early !== REVIEW_EARLY_CHOICES[i - 1] && styles.divided, on && styles.optionOn, pressed && styles.pressed]}
            >
              <View style={[styles.radio, on && styles.radioOn]}>{on && <View style={styles.radioDot} />}</View>
              <View style={styles.grow}>
                <Text style={styles.label}>{reviewOpensLabel(hours)}</Text>
                <Text style={styles.meta}>{detail(hours)}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}

const useStyles = makeStyles((colors) => ({
  meta: { fontSize: 13, color: colors.muted, lineHeight: 19, marginHorizontal: 4 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingHorizontal: 12, borderRadius: radius.md },
  optionOn: { backgroundColor: colors.primarySurface },
  divided: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.85 },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  label: { fontSize: 15, fontWeight: '600', color: colors.text },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: colors.primary },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
}));
