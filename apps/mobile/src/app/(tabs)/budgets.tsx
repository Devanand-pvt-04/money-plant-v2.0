import { ScrollView, Text } from 'react-native';
import { router } from 'expo-router';
import { Button, makeStyles } from '@/components/ui';

/** NAV-1: budgets move over from v1 next. Categories sit here meanwhile. */
export default function Budgets() {
  const styles = useStyles();
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.note}>Budgets are coming soon. Your categories are ready for them.</Text>
      <Button title="Categories" variant="secondary" onPress={() => router.push('/categories')} />
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, gap: 16 },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20 },
}));
