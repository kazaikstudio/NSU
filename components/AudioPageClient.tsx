"use client";

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Music2, Mic2, Search, Mic } from 'lucide-react';
import dynamic from 'next/dynamic';
import DockBar from './DockBar';
import FloatingButton from './FloatingButton';
import ArtistList from './ArtistList';
import { readCachedData, writeCachedData } from '@/lib/client-cache';
import { fetchAudioData, readCachedAudioData } from '@/lib/audio-data';
import { audioSortLabel, nextAudioSortOrder, type AudioSortOrder } from '@/lib/audio-sort';

const AudioCardsLatest = dynamic(() => import('./AudioCardsLatest'), {
  ssr: false,
  loading: () => <p className="py-8 text-center text-sm text-slate-400">Loading audio experience...</p>,
});

const AudioTrackList = dynamic(() => import('./AudioTrackList'), {
  ssr: false,
  loading: () => <p className="col-span-full py-10 text-center text-sm text-slate-400">Loading music library...</p>,
});

const TrendingArtist = dynamic(() => import('./TrendingArtist'), {
  ssr: false,
  loading: () => <div className="my-4 h-16 rounded-2xl border border-card1/10 bg-cardcl/50" />,
});

interface DashboardArtist {
  id: string;
  name: string;
  profileUrl?: string | null;
  totalDownloads?: number;
}

interface TrendingArtist {
  id: string;
  name: string;
  avatarUrl: string;
  downloads: number;
}

function rankTopArtists(artists: TrendingArtist[]): TrendingArtist[] {
  return [...artists]
    .sort((left, right) => right.downloads - left.downloads)
    .slice(0, 8);
}

export default function AudioPageClient() {
  const [activeTab, setActiveTab] = useState<'music' | 'artist'>('music');
  const [artistSearchTerm, setArtistSearchTerm] = useState('');
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognition | null>(null);

  const [topArtists, setTopArtists] = useState<TrendingArtist[]>([]);
  const [musicCount, setMusicCount] = useState<number | null>(null);
  const [artistCount, setArtistCount] = useState<number | null>(null);
  const [musicSortOrder, setMusicSortOrder] = useState<AudioSortOrder>('az');
  const [artistSortOrder, setArtistSortOrder] = useState<AudioSortOrder>('az');
  const [sortFeedback, setSortFeedback] = useState<{ tab: 'music' | 'artist'; order: AudioSortOrder } | null>(null);
  const sortFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (sortFeedbackTimerRef.current) clearTimeout(sortFeedbackTimerRef.current);
  }, []);

  const cycleSortOrder = (tab: 'music' | 'artist') => {
    const currentOrder = tab === 'music' ? musicSortOrder : artistSortOrder;
    const nextOrder = nextAudioSortOrder(currentOrder);
    if (tab === 'music') setMusicSortOrder(nextOrder);
    else setArtistSortOrder(nextOrder);

    setSortFeedback({ tab, order: nextOrder });
    if (sortFeedbackTimerRef.current) clearTimeout(sortFeedbackTimerRef.current);
    sortFeedbackTimerRef.current = setTimeout(() => setSortFeedback(null), 1600);
  };

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      try {
        const artists = readCachedData<TrendingArtist[]>('audio-page:trending-artists');
        if (artists && artists.length > 0) setTopArtists(rankTopArtists(artists));
      } catch {}

      try {
        const mc = readCachedData<number>('audio-page:music-count');
        if (mc != null) setMusicCount(mc);
      } catch {}

      try {
        const ac = readCachedData<number>('audio-page:artist-count');
        if (ac != null) setArtistCount(ac);
      } catch {}
    });
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('nsu-active-tab', activeTab);
    } catch {
      // ignore storage errors
    }
  }, [activeTab]);

  const startListening = useCallback(() => {
    const SpeechRecognitionAPI =
      (window as typeof window & { SpeechRecognition?: typeof SpeechRecognition; webkitSpeechRecognition?: typeof SpeechRecognition }).SpeechRecognition ||
      (window as typeof window & { webkitSpeechRecognition?: typeof SpeechRecognition }).webkitSpeechRecognition;
    if (!SpeechRecognitionAPI) return;

    const recognition = new SpeechRecognitionAPI();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (e: SpeechRecognitionEvent) => {
      setArtistSearchTerm(e.results[0][0].transcript);
    };
    recognition.onend = () => setIsListening(false);
    recognition.onerror = () => setIsListening(false);

    recognitionRef.current = recognition;
    recognition.start();
    setIsListening(true);
  }, []);

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setIsListening(false);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadArtists = async () => {
      // Static exports have no API routes; load the committed snapshot instead.
      if (process.env.NEXT_PUBLIC_STATIC_EXPORT === '1') {
        try {
          const { loadStaticDashboardData } = await import('@/lib/static-dashboard-data');
          const data = await loadStaticDashboardData();
          const mapped: TrendingArtist[] = (data.artists as unknown as DashboardArtist[] || []).map((artist) => ({
            id: artist.id,
            name: artist.name,
            avatarUrl: artist.profileUrl || '',
            downloads: Number(artist.totalDownloads || 0),
          }));
          writeCachedData('audio-page:trending-artists', mapped);
          writeCachedData('audio-page:artist-count', mapped.length);
          setArtistCount(mapped.length);
          setTopArtists(rankTopArtists(mapped));
        } catch {
          // keep the last known artists when the snapshot cannot be loaded
        }
        return;
      }
      try {
        const res = await fetch('/api/dashboard/artists', { cache: 'no-store' });
        if (!res.ok) throw new Error('Failed to load dashboard artists');
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.toLowerCase().includes('application/json')) {
          throw new Error('Failed to load dashboard artists');
        }
        const payload = await res.json();
        if (!payload || typeof payload !== 'object') throw new Error('Failed to load dashboard artists');

        const mapped: TrendingArtist[] = (payload.artists as DashboardArtist[] || []).map((artist) => ({
          id: artist.id,
          name: artist.name,
          avatarUrl: artist.profileUrl || '',
          downloads: Number(artist.totalDownloads || 0),
        }));

        if (cancelled) return;
        writeCachedData('audio-page:trending-artists', mapped);
        writeCachedData('audio-page:artist-count', mapped.length);
        setArtistCount(mapped.length);
        const next = rankTopArtists(mapped);
        setTopArtists((prev) => {
          const same =
            prev.length === next.length &&
            next.every((a, i) => a.id === prev[i].id && a.name === prev[i].name && a.avatarUrl === prev[i].avatarUrl && a.downloads === prev[i].downloads);
          return same ? prev : next;
        });
      } catch (err) {
        console.warn('Unable to load dashboard artists', err);
      }
    };

    void loadArtists();
    const handleFocus = () => void loadArtists();
    window.addEventListener('focus', handleFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadMusicCount = async () => {
      try {
        let data = process.env.NEXT_PUBLIC_STATIC_EXPORT === '1' ? null : readCachedAudioData();
        if (!data) data = await fetchAudioData();
        if (!cancelled) {
          const count = (data.tracks as unknown[] || []).length;
          writeCachedData('audio-page:music-count', count);
          setMusicCount(count);
        }
      } catch {
        // keep last known count
      }
    };

    void loadMusicCount();
    const handleFocus = () => void loadMusicCount();
    window.addEventListener('focus', handleFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  return (
    <main className="px-4 mb-10 py-5 mx-auto text-primary">
      <DockBar searchHref="/search" />

      <AudioCardsLatest />

      <p className="relative mt-2 rounded-2xl bg-cardcl/40 p-2.5 sm:p-4 sm:mt-6 text-center text-sm font-medium text-secondry shadow-xl shadow-black/20 backdrop-blur-xl md:text-left">
        <span className="absolute -top-3 left-4 rounded-full border border-navlink/30 bg-navlink/10 px-3 py-0.5 text-[10px] font-semibold tracking-wider text-navlink uppercase shadow-sm">
          🔥 Hot & Fresh
        </span>
        <span className="flex flex-col gap-0.5">
          <span className="text-sm sm:text-base font-semibold text-primary tracking-tight">
            Trending Artists on Noll Music Uganda
          </span>
          <span className="text-[11px] sm:text-xs text-secondry/60 font-normal leading-snug hidden sm:block">
            Discover fresh sounds &amp; visual creations rising right now.
          </span>
        </span>
      </p>

      {/* Mobile: 4 per page, swipe to see the next 4 */}
      <div className="sm:hidden mt-4 flex overflow-x-auto pb-4 pt-1 snap-x snap-mandatory scrollbar-none [-ms-overflow-style:none][&::-webkit-scrollbar]:hidden">
        {topArtists.length > 0 ? (
          Array.from({ length: Math.ceil(topArtists.length / 4) }, (_, pageIndex) => {
            const pageArtists = topArtists.slice(pageIndex * 4, pageIndex * 4 + 4);
            return (
              <div key={pageIndex} className="w-full shrink-0 snap-start px-1">
                <div className="grid grid-cols-4 gap-3">
                  {pageArtists.map((artist, index) => (
                    <TrendingArtist key={artist.id} artist={artist} isTop={pageIndex === 0 && index === 0} />
                  ))}
                </div>
              </div>
            );
          })
        ) : (
          <div className="w-full shrink-0 snap-start px-1">
            <TrendingArtist />
          </div>
        )}
      </div>

      {/* Desktop: all artists in a single horizontal row */}
      <div className="hidden sm:flex mt-4 gap-3 overflow-x-auto pb-4 pt-1 scrollbar-none [-ms-overflow-style:none][&::-webkit-scrollbar]:hidden">
        {topArtists.length > 0 ? (
          topArtists.map((artist, index) => (
            <TrendingArtist key={artist.id} artist={artist} isTop={index === 0} />
          ))
        ) : (
          <TrendingArtist />
        )}
      </div>

      {/* Tab header */}
      <div className="mt-4">
        <div className="flex items-center justify-between gap-4">
          {/* Left: active title + count */}
          <button
            type="button"
            onClick={() => cycleSortOrder(activeTab)}
            aria-label={`Sort ${activeTab === 'music' ? 'music' : 'artists'} by ${audioSortLabel(activeTab === 'music' ? musicSortOrder : artistSortOrder)}`}
            title="Click to change sort order"
            className="flex items-center gap-2 text-base font-bold text-primary cursor-pointer"
          >
            {activeTab === 'music'
              ? <Music2 size={16} className="shrink-0 text-navlink" />
              : <Mic2 size={16} className="shrink-0 text-navlink" />}
            {activeTab === 'music'
              ? <>All Music{(sortFeedback?.tab === 'music' || musicCount !== null) && <span className="text-secondry/60 font-medium"> ({sortFeedback?.tab === 'music' ? audioSortLabel(sortFeedback.order) : musicCount})</span>}</>
              : <>All Artists{(sortFeedback?.tab === 'artist' || artistCount !== null) && <span className="text-secondry/60 font-medium"> ({sortFeedback?.tab === 'artist' ? audioSortLabel(sortFeedback.order) : artistCount})</span>}</>}
          </button>

          {/* Right: single toggle button showing the inactive tab */}
          {activeTab === 'music' ? (
            <button
              onClick={() => setActiveTab('artist')}
              type="button"
              className="group flex items-center gap-2 rounded-full border border-navlink/25 bg-navlink/8 px-6 sm:px-40 py-2 text-xs font-semibold text-navlink shadow-sm shadow-navlink/10 transition-all duration-200 hover:border-navlink/50 hover:bg-navlink/15 hover:shadow-md hover:shadow-navlink/15 active:scale-95 cursor-pointer min-h-9"
              >
              <Mic2 size={14} strokeWidth={2} className="transition-transform duration-200 group-hover:scale-110" />
              <span>Artists</span>
            </button>
          ) : (
            <button
              onClick={() => setActiveTab('music')}
              type="button"
              className="group flex items-center gap-2 rounded-full border border-navlink/25 bg-navlink/8 px-6 sm:px-40 py-2 text-xs font-semibold text-navlink shadow-sm shadow-navlink/10 transition-all duration-200 hover:border-navlink/50 hover:bg-navlink/15 hover:shadow-md hover:shadow-navlink/15 active:scale-95 cursor-pointer min-h-9"
              >
              <Music2 size={14} strokeWidth={2} className="transition-transform duration-200 group-hover:scale-110" />
              <span>Music</span>
            </button>
          )}
        </div>

        {/* Artist-only search bar */}
        {activeTab === 'artist' && (
          <div className="mt-4 flex items-center gap-2">
            <div className="relative flex-1 group">
              <Search
                size={15}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-secondry/40 group-focus-within:text-navlink/80 pointer-events-none transition-colors duration-200"
              />
              <input
                type="search"
                value={artistSearchTerm}
                onChange={(e) => setArtistSearchTerm(e.target.value)}
                placeholder={isListening ? 'Listening…' : 'Search Artists…'}
                className="w-full rounded-full bg-cardcl/50 backdrop-blur-sm py-3 pl-11 pr-5 text-sm text-primary placeholder:text-secondry/35 shadow-sm transition-all duration-200 focus:bg-cardcl/80 focus:shadow-md focus:shadow-navlink/10 focus:ring-2 focus:ring-navlink/15 focus:outline-none"
              />
            </div>

            {/* Hold-to-talk mic button */}
            <button
              type="button"
              aria-label="Hold to search by voice"
              onPointerDown={(e) => { e.preventDefault(); startListening(); }}
              onPointerUp={stopListening}
              onPointerLeave={stopListening}
              className={[
                'shrink-0 flex items-center justify-center rounded-full w-11 h-11 transition-all duration-200 select-none touch-none',
                isListening
                  ? 'bg-navlink/15 text-navlink scale-110 shadow-md shadow-navlink/25 ring-2 ring-navlink/30'
                  : 'bg-cardcl/50 text-secondry/50 hover:bg-navlink/10 hover:text-navlink/80 active:scale-95',
              ].join(' ')}
            >
              {isListening ? (
                <span className="relative flex items-center justify-center">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-navlink/40 opacity-75" />
                  <Mic size={20} strokeWidth={2} />
                </span>
              ) : (
                <Mic size={20} strokeWidth={2} />
              )}
            </button>
          </div>
        )}
      </div>

      <div className="mt-2 max-w-8xl mx-auto">
        <div id="music-list-container" className={`grid grid-cols-1 w-full rounded-xl bg-mrow/30 overflow-hidden ${activeTab === 'music' ? '' : 'hidden'}`}>
          <AudioTrackList searchTerm="" sortOrder={musicSortOrder} />
        </div>
        <div id="artist-list-container" className={`grid grid-cols-1 w-full rounded-xl bg-mrow/30 overflow-hidden ${activeTab === 'artist' ? '' : 'hidden'}`}>
          <ArtistList searchTerm={artistSearchTerm} sortOrder={artistSortOrder} />
        </div>
      </div>

      <FloatingButton />
    </main>
  );
}
