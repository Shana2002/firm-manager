import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { roleLabel } from '../lib/roles';
import { colors } from '../lib/theme';
import type { Organization } from '../lib/types';

interface OrgPickerScreenProps {
  email: string;
  organizations: Organization[];
  loading: boolean;
  error: string | null;
  onSelect: (organization: Organization) => void;
  onRefresh: () => void;
  onSignOut: () => void;
}

export function OrgPickerScreen({
  email,
  organizations,
  loading,
  error,
  onSelect,
  onRefresh,
  onSignOut,
}: OrgPickerScreenProps) {
  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>Your workspace</Text>
        <Text style={styles.title}>Choose an organization</Text>
        <Text style={styles.lede}>Signed in as {email}</Text>

        {error ? (
          <View style={styles.noticeError}>
            <Text style={styles.noticeText}>{error}</Text>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.muted}>Loading organizations…</Text>
          </View>
        ) : null}

        {!loading && organizations.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No organizations yet</Text>
            <Text style={styles.muted}>
              Ask your firm owner for an invitation. Accept the invitation on the web app, then
              refresh here.
            </Text>
          </View>
        ) : null}

        {organizations.map((organization) => (
          <Pressable
            key={organization.id}
            style={styles.orgCard}
            onPress={() => onSelect(organization)}
          >
            <View style={styles.orgHeading}>
              <Text style={styles.orgName}>{organization.name}</Text>
              <Text style={styles.rolePill}>{roleLabel(organization.role)}</Text>
            </View>
            <Text style={styles.muted}>
              {organization.firmName} · {organization.currency}
            </Text>
          </Pressable>
        ))}

        <View style={styles.actions}>
          <Pressable style={styles.secondary} onPress={onRefresh} disabled={loading}>
            <Text style={styles.secondaryText}>Refresh</Text>
          </Pressable>
          <Pressable style={styles.linkButton} onPress={onSignOut}>
            <Text style={styles.linkText}>Sign out</Text>
          </Pressable>
        </View>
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
    marginTop: 8,
    marginBottom: 20,
  },
  noticeError: {
    backgroundColor: colors.dangerSoft,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  noticeText: {
    color: colors.ink,
    fontSize: 13,
    lineHeight: 19,
  },
  loading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 12,
  },
  muted: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
    gap: 6,
  },
  emptyTitle: {
    color: colors.ink,
    fontSize: 18,
    fontWeight: '800',
  },
  orgCard: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    padding: 18,
    marginBottom: 12,
    gap: 6,
  },
  orgHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  orgName: {
    flex: 1,
    color: colors.ink,
    fontSize: 18,
    fontWeight: '800',
  },
  rolePill: {
    color: colors.accentDark,
    backgroundColor: colors.accentSoft,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
    fontSize: 11,
    fontWeight: '800',
  },
  actions: {
    marginTop: 8,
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
  linkButton: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  linkText: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '700',
  },
});
