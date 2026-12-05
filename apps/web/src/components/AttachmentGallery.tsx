import { useEffect, useState } from 'react';
import { signedAttachmentUrl } from '../lib/attachments';
import type { CollectionAttachment } from '../lib/types';

interface AttachmentGalleryProps {
  attachments: CollectionAttachment[];
}

export function AttachmentGallery({ attachments }: AttachmentGalleryProps) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    Promise.all(
      attachments.map(async (attachment) => {
        const url = await signedAttachmentUrl(attachment.storagePath);

        return [attachment.id, url] as const;
      }),
    )
      .then((entries) => {
        if (!cancelled) {
          setUrls(Object.fromEntries(entries));
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : 'Could not load attachments');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [attachments]);

  if (attachments.length === 0) {
    return null;
  }

  if (error) {
    return <div className="notice notice-error">{error}</div>;
  }

  return (
    <div className="attachment-grid">
      {attachments.map((attachment) => {
        const url = urls[attachment.id];

        return (
          <a
            key={attachment.id}
            className="attachment-tile"
            href={url ?? '#'}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => {
              if (!url) {
                event.preventDefault();
              }
            }}
          >
            {url ? <img src={url} alt="Submission attachment" /> : <span>Loading…</span>}
          </a>
        );
      })}
    </div>
  );
}
