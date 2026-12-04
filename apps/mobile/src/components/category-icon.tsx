import { View } from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { categoryStyle, type CategoryLike } from './category-style';
import { makeStyles } from './ui';

/** A category's icon on its coloured tile (CAT-1, decision 0015). */
export function CategoryIcon({ category, size = 34 }: { category: CategoryLike; size?: number }) {
  const styles = useStyles();
  const style = categoryStyle(category);
  return (
    <View style={[styles.icon, { width: size, height: size, borderRadius: size * 0.3, backgroundColor: style.tint }]}>
      <MaterialCommunityIcons name={style.icon} size={Math.round(size * 0.56)} color={style.color} />
    </View>
  );
}

const useStyles = makeStyles(() => ({
  icon: { alignItems: 'center', justifyContent: 'center' },
}));
