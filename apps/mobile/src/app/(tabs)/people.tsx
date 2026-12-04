import { ScrollView, Text } from 'react-native';
import { makeStyles } from '@/components/ui';

/** NAV-1: people, shared costs and loans move over from v1 later. */
export default function People() {
  const styles = useStyles();
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.note}>People are coming soon: costs you share with friends, and money lent or borrowed.</Text>
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16 },
  note: { fontSize: 14, color: colors.muted, lineHeight: 20 },
}));
