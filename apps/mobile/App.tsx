import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, SafeAreaView, StyleSheet, Text } from 'react-native';
import { SubmissionScreen } from './src/components/SubmissionScreen';
import { LoginScreen } from './src/components/LoginScreen';
import { OrgPickerScreen } from './src/components/OrgPickerScreen';
import { api } from './src/lib/api';
import { supabase } from './src/lib/supabase';
import { colors } from './src/lib/theme';
import type { Organization } from './src/lib/types';

function LoadingScreen({ label }: { label: string }) {
  return (
    <SafeAreaView style={styles.loading}>
      <ActivityIndicator color={colors.accent} />
      <Text style={styles.loadingText}>{label}</Text>
    </SafeAreaView>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!supabase);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [orgsLoading, setOrgsLoading] = useState(false);
  const [orgsError, setOrgsError] = useState<string | null>(null);
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) {
      return;
    }

    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (active) {
        setSession(data.session);
        setAuthReady(true);
      }
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthReady(true);
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  const loadOrganizations = useCallback(async () => {
    if (!session) {
      return;
    }

    setOrgsLoading(true);
    setOrgsError(null);

    try {
      const list = await api.get<Organization[]>('/organizations');
      setOrganizations(list);
      setSelectedOrgId((current) =>
        current && list.some((organization) => organization.id === current) ? current : null,
      );
    } catch (error) {
      setOrgsError(error instanceof Error ? error.message : 'Could not load your organizations');
    } finally {
      setOrgsLoading(false);
    }
  }, [session]);

  useEffect(() => {
    if (!session) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOrganizations([]);
      setSelectedOrgId(null);
      setOrgsError(null);
      return;
    }

    void loadOrganizations();
  }, [loadOrganizations, session]);

  const selectedOrg =
    organizations.find((organization) => organization.id === selectedOrgId) ?? null;

  if (!authReady) {
    return (
      <>
        <StatusBar style="dark" />
        <LoadingScreen label="Loading your session…" />
      </>
    );
  }

  if (!session) {
    return (
      <>
        <StatusBar style="dark" />
        <LoginScreen configured={Boolean(supabase)} />
      </>
    );
  }

  if (selectedOrg) {
    return (
      <>
        <StatusBar style="dark" />
        <SubmissionScreen
          organization={selectedOrg}
          email={session.user.email ?? ''}
          onSwitch={() => setSelectedOrgId(null)}
          onSignOut={() => {
            void supabase?.auth.signOut();
          }}
        />
      </>
    );
  }

  return (
    <>
      <StatusBar style="dark" />
      <OrgPickerScreen
        email={session.user.email ?? ''}
        organizations={organizations}
        loading={orgsLoading}
        error={orgsError}
        onSelect={(organization) => setSelectedOrgId(organization.id)}
        onRefresh={() => void loadOrganizations()}
        onSignOut={() => {
          void supabase?.auth.signOut();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
    gap: 12,
    padding: 24,
  },
  loadingText: {
    color: colors.muted,
    fontSize: 14,
  },
});
