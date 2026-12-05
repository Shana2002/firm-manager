import { supabase } from './supabase';

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function extensionFor(type: string): string {
  if (type === 'image/png') {
    return 'png';
  }
  if (type === 'image/webp') {
    return 'webp';
  }

  return 'jpg';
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
  file: File,
): Promise<UploadedAttachment> {
  if (!supabase) {
    throw new Error('Supabase is not configured');
  }

  if (!ALLOWED_TYPES.has(file.type)) {
    throw new Error('Only JPEG, PNG, and WebP images are supported');
  }

  if (file.size < 1 || file.size > MAX_ATTACHMENT_BYTES) {
    throw new Error('Images must be 10 MB or smaller');
  }

  const path = `${firmId}/${organizationId}/${transactionId}/${crypto.randomUUID()}.${extensionFor(
    file.type,
  )}`;

  const { error } = await supabase.storage.from('attachments').upload(path, file, {
    contentType: file.type,
    upsert: false,
  });

  if (error) {
    throw new Error(error.message);
  }

  return { storagePath: path, mimeType: file.type, sizeBytes: file.size };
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

  return data.signedUrl;
}
