import { Platform } from 'react-native';

function forPlatform(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  // 10.0.2.2 is the Android emulator's host alias. In a desktop browser
  // (Expo web) the host itself is reachable on loopback.
  return Platform.OS === 'web' ? value.replace('10.0.2.2', '127.0.0.1') : value;
}

export const supabaseUrl = forPlatform(process.env.EXPO_PUBLIC_SUPABASE_URL);
export const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
export const apiUrl = forPlatform(process.env.EXPO_PUBLIC_API_URL);
