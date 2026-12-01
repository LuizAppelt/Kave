import { useEffect, useState, type ReactNode } from 'react';
import { getAvatarStyle } from '../lib/sfx';

interface UserAvatarProps {
  name: string;
  avatarUrl?: string | null;
  sizeClass?: string;
  className?: string;
  title?: string;
  children?: ReactNode;
}

function getSafeAvatarSrc(url?: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return null;
}

export function UserAvatar({
  name,
  avatarUrl,
  sizeClass = 'h-8 w-8 text-xs',
  className = '',
  title,
  children,
}: UserAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const safeSrc = getSafeAvatarSrc(avatarUrl);
  const fallbackClass = getAvatarStyle(name || 'kave');
  const showImage = Boolean(safeSrc && !imgFailed);

  return (
    <span
      title={title}
      className={`relative flex shrink-0 items-center justify-center rounded-full font-semibold uppercase ${sizeClass} ${
        showImage ? 'bg-[var(--kave-surface)]' : fallbackClass
      } ${className}`}
    >
      {showImage ? (
        <img
          src={safeSrc!}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full rounded-full object-cover"
        />
      ) : (
        Array.from(name || 'K')[0]
      )}
      {children}
    </span>
  );
}
