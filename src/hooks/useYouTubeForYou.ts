import { useEffect, useState } from 'react';
import { rememberYouTubeVideos, searchYouTube, type YouTubeVideo } from '../services/youtube';
import { pickYouTubeInterests } from '../utils/youtubeHistory';
import { wasReachedByBack } from './useRouter';

// The "YouTube" row: videos for this TV's latest searches (and up to 2 watched videos), mixed
// together. Before there is any history it shows new songs and trailers, so it's never empty.

const PER_SEARCH = 6;
const PER_WATCHED = 3;
const MIN_ROW = 12;
const ROW_SIZE = 24;
const STARTER_SEARCHES = ['new hindi songs', 'latest movie trailers'];

// The last mix shown, so Back to a page shows the very same videos (and the remote's highlight
// can go back to the one it was on) even if the history changed meanwhile.
let lastMix: { key: string; videos: YouTubeVideo[] } | null = null;

interface Source {
  videos: YouTubeVideo[];
  cap: number;
}

function mix(sources: Source[]): YouTubeVideo[] {
  const out: YouTubeVideo[] = [];
  const seen = new Set<string>();
  const take = (v: YouTubeVideo | undefined) => {
    if (!v || out.length >= ROW_SIZE) return;
    // The same video uploaded twice (same title) shows once
    const titleKey = v.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(v.id) || seen.has(titleKey)) return;
    seen.add(v.id);
    seen.add(titleKey);
    out.push(v);
  };
  const longest = Math.max(0, ...sources.map((s) => s.videos.length));
  // Take turns (1st video of each search, then the 2nd of each, ...) up to each one's share
  for (let i = 0; i < longest; i += 1) {
    for (const s of sources) if (i < s.cap) take(s.videos[i]);
  }
  // Still short (only one or two searches so far): fill up from the rest
  for (let i = 0; i < longest && out.length < MIN_ROW; i += 1) {
    for (const s of sources) if (i >= s.cap && out.length < MIN_ROW) take(s.videos[i]);
  }
  return out;
}

async function fetchSources(list: Array<{ text: string; cap: number }>): Promise<Source[]> {
  const results = await Promise.all(
    list.map((item) =>
      searchYouTube(item.text)
        .then((r): Source => ({ videos: r.videos, cap: item.cap }))
        .catch(() => null)
    )
  );
  return results.filter((r): r is Source => r !== null);
}

export function useYouTubeForYou(): { videos: YouTubeVideo[]; loading: boolean; failed: boolean } {
  const [state, setState] = useState<{ videos: YouTubeVideo[]; loading: boolean; failed: boolean }>(() => {
    if (lastMix && wasReachedByBack()) return { videos: lastMix.videos, loading: false, failed: false };
    return { videos: [], loading: true, failed: false };
  });

  useEffect(() => {
    if (lastMix && wasReachedByBack() && state.videos === lastMix.videos) return;
    const interests = pickYouTubeInterests();
    const searches =
      interests.length > 0
        ? interests.map((i) => ({ text: i.text, cap: i.kind === 'video' ? PER_WATCHED : PER_SEARCH }))
        : STARTER_SEARCHES.map((text) => ({ text, cap: PER_SEARCH }));
    const key = searches.map((s) => s.text).join('\n').toLowerCase();
    if (lastMix && lastMix.key === key) {
      setState({ videos: lastMix.videos, loading: false, failed: false });
      return;
    }
    let cancelled = false;
    void (async () => {
      let sources = await fetchSources(searches);
      if (cancelled) return;
      let videos = mix(sources);
      // Little history yet: top the row up with the starter searches
      if (videos.length < MIN_ROW && interests.length > 0) {
        const extra = await fetchSources(STARTER_SEARCHES.map((text) => ({ text, cap: PER_SEARCH })));
        if (cancelled) return;
        sources = [...sources, ...extra];
        videos = mix(sources);
      }
      rememberYouTubeVideos(videos);
      if (videos.length > 0) lastMix = { key, videos };
      setState({ videos, loading: false, failed: sources.length === 0 });
    })();
    return () => {
      cancelled = true;
    };
    // Runs once per visit: the row doesn't reshuffle while it is on screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return state;
}
