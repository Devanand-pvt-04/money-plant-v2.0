import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';
import { router, useLocalSearchParams } from 'expo-router';
import { costFromAverage, parseRupees, scaleDecimal } from '@money-plant/core';
import type { LocalHolding } from '@money-plant/db-schema';
import { formatE4 } from '@/components/format';
import { rupees } from '@/components/investment-cards';
import { FormScroll } from '@/components/keyboard';
import { Button, Chip, Chips, ErrorText, Field, makeStyles } from '@/components/ui';
import { getHolding, setHoldingCost } from '@/lib/demat';
import { toError } from '@/lib/errors';

/** NW-5: depository statements have no purchase price, so the user adds what they paid for a holding. */
export default function HoldingCost() {
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [holding, setHolding] = useState<LocalHolding | null>(null);
  const [mode, setMode] = useState<'average' | 'total'>('average');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getHolding(id).then(setHolding, () => setError("Couldn't read this holding on this phone. Try again."));
  }, [id]);

  if (!holding) return <View style={styles.container}>{error && <ErrorText>{error}</ErrorText>}</View>;
  const units = formatE4(holding.unitsE4, 4);
  const averageE4 = mode === 'average' ? scaleDecimal(text.replace(/[₹,\s]/g, ''), 4) : null;
  const total = mode === 'total' ? parseRupees(text) : averageE4 !== null ? costFromAverage(holding.unitsE4, averageE4) : null;

  async function save() {
    if (total === null || total < 0) return setError(mode === 'average' ? 'Enter the average price per unit, for example 1,234.50' : 'Enter the total you paid, for example 25,000');
    setSaving(true);
    try {
      await setHoldingCost(id, mode === 'average' && averageE4 !== null ? { averagePriceE4: averageE4 } : { total });
    } catch (e) {
      setSaving(false);
      return setError(toError(e).message);
    }
    router.back();
  }

  return (
    <FormScroll contentContainerStyle={styles.container}>
      <Text style={styles.title}>{holding.symbol ?? holding.scheme}</Text>
      <Text style={styles.body}>
        {units} units. Your broker's holdings screen shows the average price you paid for each. It's used only to show your gain.
      </Text>
      <Chips>
        <Chip label="Average price" selected={mode === 'average'} onPress={() => setMode('average')} />
        <Chip label="Total paid" selected={mode === 'total'} onPress={() => setMode('total')} />
      </Chips>
      <Field
        label={mode === 'average' ? 'Average price per unit (₹)' : 'Total paid (₹)'}
        value={text}
        onChangeText={(t) => {
          setText(t);
          setError(null);
        }}
        keyboardType="decimal-pad"
        autoFocus
      />
      {mode === 'average' && total !== null && <Text style={styles.body}>That's {rupees(total)} in all.</Text>}
      {error && <ErrorText>{error}</ErrorText>}
      <View style={styles.actions}>
        <Button title="Save" onPress={() => void save()} loading={saving} disabled={text.trim() === ''} />
      </View>
    </FormScroll>
  );
}

const useStyles = makeStyles((colors) => ({
  container: { padding: 16, paddingBottom: 48, gap: 10 },
  title: { fontSize: 18, fontWeight: '700', color: colors.text },
  body: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  actions: { marginTop: 16 },
}));
