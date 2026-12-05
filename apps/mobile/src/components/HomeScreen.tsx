import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { roleLabel } from '../lib/roles';
import { colors } from '../lib/theme';
import type { Organization } from '../lib/types';

interface HomeScreenProps {
  organization: Organization;
  email: string;
  onSwitch: () => void;
  onSignOut: () => void;
}

export function HomeScreen({ organization, email, onSwitch, onSignOut }: HomeScreenProps) {
  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>Organization</Text>
        <Text style={styles.title}>{organization.name}</Text>
        <Text style={styles.lede}>
          {organization.firmName} · {organization.currency} · {roleLabel(organization.role)}
        </Text>

        <View style={styles.card}>
          <Text style={styles.cardEyebrow}>Books</Text>
          <Text style={styles.cardTitle}>No transactions yet</Text>
          <Text style={styles.muted}>
            Expense and income submission screens arrive in Phase 3. Your accountant manages the
            books from the web workspace.
          </Text>
        </View>

        <Pressable style={styles.secondary} onPress={onSwitch}>
          <Text style={styles.secondaryText}>Switch organization</Text>
        </Pressable>

        <Text style={styles.email}>{email}</Text>
        <Pressable style={styles.linkButton} onPress={onSignOut}>
          <Text style={styles.linkText}>Sign out</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: 24,
    paddingBottom: 40,
  },
  eyebrow: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 2,
    textTransform: 'uppercase',
    marginBottom: 10,
  },
  title: {
    color: colors.ink,
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -1,
  },
  lede: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
    marginTop: 8,
    marginBottom: 22,
  },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    padding: 20,
    gap: 8,
    marginBottom: 18,
  },
  cardEyebrow: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 2,
    textTransform: 'uppercase',
  },
  cardTitle: {
    color: colors.ink,
    fontSize: 22,
    fontWeight: '800',
  },
  muted: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
  },
  secondary: {
    backgroundColor: colors.accentSoft,
    borderRadius: 12,
    alignItems: 'center',
    minHeight: 46,
    justifyContent: 'center',
  },
  secondaryText: {
    color: colors.accentDark,
    fontSize: 15,
    fontWeight: '800',
  },
  email: {
    color: colors.muted,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 24,
  },
  linkButton: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  linkText: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '700',
  },
});
