import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BottomTabInset } from '@/constants/theme';

export default function DetailsScreen() {
  const safeAreaInsets = useSafeAreaInsets();
  const insets = {
    ...safeAreaInsets,
    bottom: safeAreaInsets.bottom + BottomTabInset + 16,
  };

  const contentPlatformStyle = Platform.select({
    android: {
      paddingTop: insets.top + 12,
      paddingBottom: insets.bottom,
    },
    web: {
      paddingTop: 32,
      paddingBottom: 32,
    },
  });

  return (
    <ScrollView
      style={styles.scrollView}
      contentContainerStyle={[styles.contentContainer, contentPlatformStyle]}
    >
      <View style={styles.container}>
        <Text style={styles.title}>Device information</Text>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Device ID</Text>
          <Text style={styles.topic}>esp32-door-01</Text>
          <View style={styles.divider} />
          <Text style={styles.cardTitle}>Status topic</Text>
          <Text style={styles.topic}>doorlock/esp32-door-01/status</Text>
          <View style={styles.divider} />
          <Text style={styles.cardTitle}>Command topic</Text>
          <Text style={styles.topic}>doorlock/esp32-door-01/cmd</Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollView: { flex: 1, backgroundColor: '#F4F7FB' },
  contentContainer: { alignItems: 'center' },
  container: { maxWidth: 760, width: '100%', paddingHorizontal: 20, flexGrow: 1 },
  title: { color: '#0F172A', fontSize: 24, fontWeight: '800', marginBottom: 16 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    marginBottom: 16,
  },
  cardTitle: { color: '#0F172A', fontSize: 14, fontWeight: '800' },
  divider: { height: 1, backgroundColor: '#F1F5F9', marginVertical: 8 },
  topic: { color: '#2563EB', fontSize: 12, marginTop: 8, fontFamily: 'monospace' },
});
