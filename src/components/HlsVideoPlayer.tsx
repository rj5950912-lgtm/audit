import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { AlertCircle, Loader2, Volume2 } from 'lucide-react';

interface HlsVideoPlayerProps {
  src: string;
  fallbackSrc?: string;
  poster?: string;
  title?: string;
  brandName?: string;
}

export const HlsVideoPlayer: React.FC<HlsVideoPlayerProps> = ({
  src,
  fallbackSrc,
  poster,
  title,
  brandName,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [levels, setLevels] = useState<{ index: number; height: number; bitrate: number }[]>([]);
  const [currentLevel, setCurrentLevel] = useState<number>(-1);
  const hlsRef = useRef<Hls | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    setStatus('loading');
    setErrorMsg('');
    setLevels([]);
    setCurrentLevel(-1);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    let usedFallback = false;

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
      });
      hlsRef.current = hls;
      hls.loadSource(src);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        setStatus('ready');
        const parsedLevels = data.levels.map((lvl, idx) => ({
          index: idx,
          height: lvl.height || 0,
          bitrate: lvl.bitrate || 0,
        }));
        setLevels(parsedLevels);
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          if (!usedFallback && fallbackSrc && fallbackSrc !== src) {
            usedFallback = true;
            setStatus('loading');
            hls.loadSource(fallbackSrc);
            return;
          }
          setStatus('error');
          setErrorMsg(
            data.details
              ? `Stream playback error: ${data.details}`
              : 'Unable to load HLS stream.'
          );
        }
      });

      return () => {
        hls.destroy();
        hlsRef.current = null;
      };
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src;
      const onMeta = () => setStatus('ready');
      const onErr = () => {
        if (!usedFallback && fallbackSrc && fallbackSrc !== src) {
          usedFallback = true;
          video.src = fallbackSrc;
          return;
        }
        setStatus('error');
        setErrorMsg('Browser failed to play native HLS stream.');
      };
      video.addEventListener('loadedmetadata', onMeta);
      video.addEventListener('error', onErr);
      return () => {
        video.removeEventListener('loadedmetadata', onMeta);
        video.removeEventListener('error', onErr);
      };
    } else {
      setStatus('error');
      setErrorMsg('HLS playback is not supported in this browser.');
    }
  }, [src, fallbackSrc]);

  const handleQualityChange = (levelIndex: number) => {
    setCurrentLevel(levelIndex);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIndex;
    }
  };

  return (
    <div className="bg-black rounded-2xl overflow-hidden border border-slate-800 shadow-2xl">
      <div className="relative aspect-video bg-slate-950 flex items-center justify-center">
        <video
          ref={videoRef}
          poster={poster || undefined}
          controls
          playsInline
          className="w-full h-full object-contain"
        />

        {brandName && (
          <div className="absolute top-3 right-3 pointer-events-none px-2.5 py-1 rounded-md bg-slate-950/80 backdrop-blur border border-rose-500/30 text-[11px] font-semibold text-rose-400">
            {brandName}
          </div>
        )}

        {status === 'loading' && (
          <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-xs flex flex-col items-center justify-center gap-2 pointer-events-none">
            <Loader2 className="w-6 h-6 text-rose-400 animate-spin" />
            <span className="text-xs text-slate-300">Loading live HLS manifest...</span>
          </div>
        )}

        {status === 'error' && (
          <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center p-6 text-center gap-2">
            <AlertCircle className="w-7 h-7 text-rose-400" />
            <p className="text-xs text-rose-300 font-medium">{errorMsg}</p>
          </div>
        )}
      </div>

      <div className="bg-slate-900/90 px-4 py-2.5 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-slate-300 truncate max-w-md">
          <Volume2 className="w-3.5 h-3.5 text-rose-400 shrink-0" />
          <span className="truncate font-medium">{title || 'Live HLS Stream'}</span>
        </div>

        {levels.length > 0 && (
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-slate-400">Quality:</span>
            <select
              value={currentLevel}
              onChange={(e) => handleQualityChange(Number(e.target.value))}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-rose-500"
            >
              <option value={-1}>Auto</option>
              {levels.map((lvl) => (
                <option key={lvl.index} value={lvl.index}>
                  {lvl.height ? `${lvl.height}p` : `Track ${lvl.index + 1}`} (
                  {Math.round(lvl.bitrate / 1000)} kbps)
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </div>
  );
};
