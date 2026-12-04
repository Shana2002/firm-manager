import { APP_NAME } from '@firmmanger/shared';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.eyebrow}>Scaffold ready</Text>
      <Text style={styles.title}>{APP_NAME}</Text>
      <Text style={styles.lede}>The monorepo, tooling, and local services are in place.</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'flex-start',
    justifyContent: 'center',
    backgroundColor: '#f4f1ea',
    padding: 32,
  },
  eyebrow: {
    color: '#6b5a3e',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2,
    marginBottom: 12,
    textTransform: 'uppercase',
  },
  title: {
    color: '#17212b',
    fontSize: 48,
    fontWeight: '800',
    letterSpacing: -2,
  },
  lede: {
    color: '#4b5563',
    fontSize: 17,
    lineHeight: 26,
    marginTop: 16,
    maxWidth: 320,
  },
});
