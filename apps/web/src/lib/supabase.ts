import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase =
  typeof url === 'string' && typeof anonKey === 'string' && url && anonKey
    ? createClient(url, anonKey)
    : null;
