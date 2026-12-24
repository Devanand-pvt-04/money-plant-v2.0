import { ScrollView, View } from 'react-native';
import { Text } from '@/components/text';
import { LeakNote } from '@/components/leak-notes';
import { makeStyles } from '@/components/ui';
import { loadLeaks, type LeakData } from '@/lib/leaks';
import { useLedger } from '@/lib/use-ledger';

/** HOME-5 (decision 0059): every finding worth a look, each with its entries. */
export default function WorthALook() {
  const styles = useStyles();
  const { data } = useLedger<LeakData | null>(loadLeaks, null, 'worth-a-look');
  return (
    <ScrollView contentContainerStyle={styles.container}>
      {data && data.leaks.length === 0 && (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>Nothing worth a look</Text>
          <Text style={styles.body}>
            Money Plant checks your entries for price rises, double charges, bank charges, subscriptions, first charges abroad and unusually big first payments.
          </Text>
        </View>
      )}
      {data?.leaks.map((leak) => <LeakNote key={leak.key} leak={leak} data={data} full />)}
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  empty: { paddingTop: 40, gap: 6 },
  emptyTitle: { fontSize: 17, fontWeight: '600', color: colors.text },
  body: { fontSize: 14, color: colors.secondary, lineHeight: 20 },
}));
