import { Platform } from 'react-native';
import { supabaseUrl } from './env';
import { supabase } from './supabase';

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function randomId(): string {
  const cryptoObject = globalThis.crypto as { randomUUID?: () => string } | undefined;

  if (cryptoObject?.randomUUID) {
    return cryptoObject.randomUUID();
  }

  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const value = Math.floor(Math.random() * 16);
    const digit = char === 'x' ? value : (value & 0x3) | 0x8;

    return digit.toString(16);
  });
}

export function deviceUrl(url: string): string {
  if (Platform.OS === 'web' || !supabaseUrl) {
    return url;
  }

  try {
    const base = new URL(supabaseUrl);
    const parsed = new URL(url);
    parsed.protocol = base.protocol;
    parsed.host = base.host;

    return parsed.toString();
  } catch {
    return url;
  }
}

export interface UploadedAttachment {
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
}

export async function uploadAttachment(
  firmId: string,
  organizationId: string,
  transactionId: string,
  uri: string,
  mimeType = 'image/jpeg',
): Promise<UploadedAttachment> {
  if (!supabase) {
    throw new Error('Supabase is not configured');
  }

  const response = await fetch(uri);
  const buffer = await response.arrayBuffer();

  if (buffer.byteLength < 1 || buffer.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new Error('Images must be 10 MB or smaller');
  }

  const extension = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  const path = `${firmId}/${organizationId}/${transactionId}/${randomId()}.${extension}`;

  const { error } = await supabase.storage.from('attachments').upload(path, buffer, {
    contentType: mimeType,
    upsert: false,
  });

  if (error) {
    throw new Error(error.message);
  }

  return { storagePath: path, mimeType, sizeBytes: buffer.byteLength };
}

export async function signedAttachmentUrl(storagePath: string): Promise<string> {
  if (!supabase) {
    throw new Error('Supabase is not configured');
  }

  const { data, error } = await supabase.storage
    .from('attachments')
    .createSignedUrl(storagePath, 3600);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message ?? 'Could not open attachment');
  }

  return deviceUrl(data.signedUrl);
}
