import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { APP_NAME } from '@firmmanger/shared';
import { supabase } from '../lib/supabase';
import { colors } from '../lib/theme';

interface LoginScreenProps {
  configured: boolean;
}

export function LoginScreen({ configured }: LoginScreenProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit() {
    setError(null);
    setInfo(null);

    if (!supabase) {
      setError(
        'Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in apps/mobile/.env.',
      );
      return;
    }

    setBusy(true);

    try {
      const result =
        mode === 'signin'
          ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
          : await supabase.auth.signUp({ email: email.trim(), password });

      if (result.error) {
        setError(result.error.message);
        return;
      }

      if (mode === 'signup' && !result.data.session) {
        setInfo('Account created. Check your email to confirm, then sign in.');
        setMode('signin');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.eyebrow}>Accountant workspace</Text>
          <Text style={styles.title}>{APP_NAME}</Text>
          <Text style={styles.lede}>
            Sign in to see your organizations and the books assigned to you.
          </Text>

          {!configured ? (
            <View style={[styles.notice, styles.noticeWarn]}>
              <Text style={styles.noticeText}>
                Supabase auth is not configured. Copy apps/mobile/.env.example to .env and restart
                Metro.
              </Text>
            </View>
          ) : null}

          {error ? (
            <View style={[styles.notice, styles.noticeError]}>
              <Text style={styles.noticeText}>{error}</Text>
            </View>
          ) : null}

          {info ? (
            <View style={[styles.notice, styles.noticeOk]}>
              <Text style={styles.noticeText}>{info}</Text>
            </View>
          ) : null}

          <View style={styles.field}>
            <Text style={styles.label}>Email</Text>
            <TextInput
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              placeholder="you@example.com"
              placeholderTextColor={colors.muted}
              editable={configured && !busy}
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Password</Text>
            <TextInput
              value={password}
              onChangeText={setPassword}
              autoCapitalize="none"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              secureTextEntry
              placeholder="At least 6 characters"
              placeholderTextColor={colors.muted}
              editable={configured && !busy}
              style={styles.input}
            />
          </View>

          <Pressable
            style={[styles.primary, (!configured || busy) && styles.disabled]}
            onPress={() => void handleSubmit()}
            disabled={!configured || busy}
          >
            {busy ? (
              <ActivityIndicator color={colors.surfaceStrong} />
            ) : (
              <Text style={styles.primaryText}>
                {mode === 'signin' ? 'Sign in' : 'Create account'}
              </Text>
            )}
          </Pressable>

          <Pressable
            style={styles.linkButton}
            onPress={() => {
              setMode(mode === 'signin' ? 'signup' : 'signin');
              setError(null);
              setInfo(null);
            }}
            disabled={!configured || busy}
          >
            <Text style={styles.linkText}>
              {mode === 'signin'
                ? 'Need an account? Create one'
                : 'Already have an account? Sign in'}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  flex: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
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
    fontSize: 40,
    fontWeight: '800',
    letterSpacing: -1.5,
  },
  lede: {
    color: colors.muted,
    fontSize: 16,
    lineHeight: 24,
    marginTop: 12,
    marginBottom: 20,
  },
  notice: {
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  noticeWarn: {
    backgroundColor: colors.warnSoft,
  },
  noticeError: {
    backgroundColor: colors.dangerSoft,
  },
  noticeOk: {
    backgroundColor: colors.okSoft,
  },
  noticeText: {
    color: colors.ink,
    fontSize: 13,
    lineHeight: 19,
  },
  field: {
    marginBottom: 14,
  },
  label: {
    color: colors.ink,
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 6,
  },
  input: {
    backgroundColor: colors.surfaceStrong,
    borderColor: colors.lineStrong,
    borderWidth: 1,
    borderRadius: 10,
    color: colors.ink,
    fontSize: 16,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  primary: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    marginTop: 4,
  },
  primaryText: {
    color: colors.surfaceStrong,
    fontSize: 16,
    fontWeight: '800',
  },
  disabled: {
    opacity: 0.55,
  },
  linkButton: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  linkText: {
    color: colors.accentDark,
    fontSize: 14,
    fontWeight: '700',
  },
});
