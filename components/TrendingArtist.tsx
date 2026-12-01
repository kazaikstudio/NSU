'use client';

import React from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';

export interface Artist {
  id: string;
  name: string;
  avatarUrl: string;
  downloads?: number;
}

interface TrendingArtistProps {
  artist?: Artist;
  isTop?: boolean;
}

const TrendingArtist: React.FC<TrendingArtistProps> = ({ artist, isTop }) => {
  const router = useRouter();

  if (!artist) {
    return null;
  }

  const handleOpenArtist = () => {
    if (artist.id) {
      router.push(`/artist?id=${encodeURIComponent(artist.id)}`);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleOpenArtist();
    }
  };

  function normalizeImageUrl(url?: string) {
    if (!url) return undefined;
    try {
      const driveFileMatch = url.match(/\/d\/([a-zA-Z0-9_-]+)|[?&]id=([a-zA-Z0-9_-]+)/);
      const fileId = driveFileMatch ? (driveFileMatch[1] || driveFileMatch[2]) : null;
      if (fileId) return `https://drive.google.com/thumbnail?id=${fileId}&sz=w400`;
      return url;
    } catch {
      return url;
    }
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleOpenArtist}
      onKeyDown={handleKeyDown}
      aria-label={`Open ${artist.name || 'artist'} profile`}
      className="relative flex flex-col items-center gap-1.5 w-full sm:w-28 shrink-0 text-center cursor-pointer"
    >
      {isTop && (
        <div className="absolute -top-1 left-1 z-10 bg-amber-400 text-black text-[10px] px-2 py-0.5 rounded-full font-semibold shadow">
          Top Artist
        </div>
      )}

      {/* Circular Avatar */}
      <div className="relative mt-4 w-16 h-16 sm:w-28 sm:h-28 rounded-full overflow-hidden border border-white/10 shadow-lg bg-zinc-800 shrink-0">
        {artist.avatarUrl ? (
          <Image
            fill
            unoptimized
            src={normalizeImageUrl(artist.avatarUrl) || '/noll.jpg'}
            alt={artist.name || 'Artist'}
            sizes="(max-width: 640px) 64px, 112px"
            className="object-cover transition-transform duration-300 hover:scale-110"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-zinc-400 text-xl sm:text-2xl font-semibold">
            {artist.name?.[0]?.toUpperCase() || '?'}
          </div>
        )}
      </div>

      {/* Artist Name */}
      <span className="text-primary font-medium text-xs sm:text-base truncate w-full px-1">
        {artist.name || 'Unknown Artist'}
      </span>

    </div>
  );
};

export default TrendingArtist;
