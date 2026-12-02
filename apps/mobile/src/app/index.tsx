import { Text, View } from 'react-native';
import { Card, SectionTitle, makeStyles } from '@/components/ui';

/** A holding screen until sign-in and the tabs move over from v1. */
export default function Index() {
  const styles = useStyles();
  return (
    <View style={styles.screen}>
      <SectionTitle>Money Plant</SectionTitle>
      <Card>
        <Text style={styles.body}>Your money, in one place. More is on the way.</Text>
      </Card>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: colors.background },
  body: { fontSize: 16, color: colors.text },
}));
