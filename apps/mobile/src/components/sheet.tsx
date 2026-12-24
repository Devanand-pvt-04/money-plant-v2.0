import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardGap } from './keyboard';
import { radius, makeStyles } from './ui';

/**
 * A panel that slides up from the bottom over a dimmed screen. Tapping the
 * dimmed part or the back button closes it. `tall` fills most of the screen,
 * for lists that scroll.
 */
export function Sheet(props: { visible: boolean; onClose: () => void; title?: string; tall?: boolean; children: ReactNode }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={props.visible} transparent animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={props.onClose}>
      <View style={styles.root}>
        <Pressable accessibilityLabel="Close" style={styles.backdrop} onPress={props.onClose} />
        <View style={[styles.sheet, props.tall && styles.tall, { paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.handle} />
          {props.title && <Text style={styles.title}>{props.title}</Text>}
          {props.children}
        </View>
        {/* Android draws edge to edge, so the sheet moves up above the keyboard itself. */}
        <KeyboardGap style={styles.keyboard} />
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((colors) => ({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 12,
    maxHeight: '92%',
  },
  tall: { height: '88%', flexShrink: 1 },
  keyboard: { backgroundColor: colors.surface },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: radius.pill, backgroundColor: colors.border },
  title: { fontSize: 19, fontWeight: '700', color: colors.text, marginHorizontal: 4 },
}));
