import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

interface CacheEntry {
  data: unknown;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();
const MAX_CACHE_ENTRIES = 500;

function getCached(key: string): unknown | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

function setCached(key: string, data: unknown, ttlMs: number): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = cache.keys().next().value;
    if (firstKey) cache.delete(firstKey);
  }
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

function getTmdbCredential(): string | null {
  const key = process.env.TMDB_API_KEY?.trim() || process.env.TMDB_READ_ACCESS_TOKEN?.trim();
  if (!key || key === 'MY_TMDB_API_KEY') {
    return null;
  }
  return key;
}

class TmdbHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function fetchFromTmdb(
  endpoint: string,
  params: Record<string, string> = {},
  ttlMs = 5 * 60 * 1000
): Promise<unknown> {
  const credential = getTmdbCredential();
  if (!credential) {
    throw new TmdbHttpError(
      503,
      'TMDB_KEY_MISSING',
      'TMDB API key is not configured. Add TMDB_API_KEY in your server environment secrets.'
    );
  }

  const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = new URL(`${TMDB_BASE_URL}${normalizedEndpoint}`);

  for (const [k, v] of Object.entries(params)) {
    if (v !== '') {
      url.searchParams.set(k, v);
    }
  }

  const cacheKey = `${normalizedEndpoint}?${url.searchParams.toString()}`;
  const cached = getCached(cacheKey);
  if (cached !== null) {
    return cached;
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (credential.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${credential}`;
  } else {
    url.searchParams.set('api_key', credential);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const upstream = await fetch(url.toString(), {
      headers,
      signal: controller.signal,
    });

    if (!upstream.ok) {
      if (upstream.status === 401) {
        throw new TmdbHttpError(
          502,
          'TMDB_KEY_INVALID',
          'The TMDB API key was rejected by TMDB. Verify your TMDB_API_KEY secret.'
        );
      }
      if (upstream.status === 404) {
        throw new TmdbHttpError(404, 'NOT_FOUND', 'Requested title or season was not found on TMDB.');
      }
      if (upstream.status === 429) {
        throw new TmdbHttpError(429, 'RATE_LIMITED', 'TMDB rate limit reached. Please try again shortly.');
      }
      throw new TmdbHttpError(502, 'TMDB_UPSTREAM_ERROR', `TMDB request failed with status ${upstream.status}.`);
    }

    const data: unknown = await upstream.json();
    setCached(cacheKey, data, ttlMs);
    return data;
  } catch (err) {
    if (err instanceof TmdbHttpError) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new TmdbHttpError(504, 'TMDB_TIMEOUT', 'TMDB request timed out.');
    }
    throw new TmdbHttpError(502, 'TMDB_NETWORK_ERROR', 'Unable to reach TMDB service.');
  } finally {
    clearTimeout(timeout);
  }
}

function handleApiError(res: Response, err: unknown): void {
  if (err instanceof TmdbHttpError) {
    res.status(err.status).json({ code: err.code, error: err.message });
    return;
  }
  res.status(500).json({ code: 'INTERNAL_ERROR', error: 'Unexpected server error.' });
}

function parsePositiveInt(raw: unknown, min = 1, max = 999999999): number | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num < min || num > max) return null;
  return num;
}

function parsePage(raw: unknown): string {
  const num = parsePositiveInt(raw, 1, 500);
  return num ? String(num) : '1';
}

const VALID_MOVIE_CATEGORIES = new Set(['popular', 'top_rated', 'now_playing', 'upcoming']);
const VALID_TV_CATEGORIES = new Set(['popular', 'top_rated', 'on_the_air', 'airing_today']);
const VALID_SORT_OPTIONS = new Set([
  'popularity.desc',
  'vote_average.desc',
  'primary_release_date.desc',
  'first_air_date.desc',
  'vote_count.desc',
]);

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      tmdbConfigured: getTmdbCredential() !== null,
    });
  });

  app.get('/api/tmdb/trending/:mediaType/:timeWindow', async (req: Request, res: Response) => {
    try {
      const { mediaType, timeWindow } = req.params;
      if (mediaType !== 'movie' && mediaType !== 'tv' && mediaType !== 'all') {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid mediaType.' });
        return;
      }
      if (timeWindow !== 'day' && timeWindow !== 'week') {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid timeWindow.' });
        return;
      }
      const page = parsePage(req.query.page);
      const data = await fetchFromTmdb(`/trending/${mediaType}/${timeWindow}`, {
        language: 'en-US',
        page,
      });
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/movies/:category', async (req: Request, res: Response) => {
    try {
      const { category } = req.params;
      if (!VALID_MOVIE_CATEGORIES.has(category)) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid movie category.' });
        return;
      }
      const page = parsePage(req.query.page);
      const data = await fetchFromTmdb(`/movie/${category}`, {
        language: 'en-US',
        page,
      });
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/tv/:param', async (req: Request, res: Response) => {
    try {
      const { param } = req.params;
      if (/^\d+$/.test(param)) {
        const id = parsePositiveInt(param);
        if (!id) {
          res.status(400).json({ code: 'INVALID_ID', error: 'Invalid TV show ID.' });
          return;
        }
        const data = await fetchFromTmdb(
          `/tv/${id}`,
          {
            language: 'en-US',
            append_to_response: 'credits,recommendations,videos',
          },
          2 * 60 * 1000
        );
        res.json(data);
        return;
      }

      if (!VALID_TV_CATEGORIES.has(param)) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid TV category.' });
        return;
      }
      const page = parsePage(req.query.page);
      const data = await fetchFromTmdb(`/tv/${param}`, {
        language: 'en-US',
        page,
      });
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/discover/:mediaType', async (req: Request, res: Response) => {
    try {
      const { mediaType } = req.params;
      if (mediaType !== 'movie' && mediaType !== 'tv') {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid mediaType.' });
        return;
      }
      const page = parsePage(req.query.page);
      const rawGenres = typeof req.query.with_genres === 'string' ? req.query.with_genres.trim() : '';
      if (rawGenres && !/^\d+(,\d+)*$/.test(rawGenres)) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid genre filter.' });
        return;
      }
      const rawLang =
        typeof req.query.with_original_language === 'string'
          ? req.query.with_original_language.trim().toLowerCase()
          : '';
      if (rawLang && !/^[a-z]{2}$/.test(rawLang)) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid original language filter.' });
        return;
      }

      const rawOriginCountry =
        typeof req.query.with_origin_country === 'string'
          ? req.query.with_origin_country.trim().toUpperCase()
          : '';
      if (rawOriginCountry && !/^[A-Z]{2}(\|[A-Z]{2})*$/.test(rawOriginCountry)) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid origin country filter.' });
        return;
      }

      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      const rawDateLte =
        typeof req.query.date_lte === 'string' ? req.query.date_lte.trim() : '';
      const rawDateGte =
        typeof req.query.date_gte === 'string' ? req.query.date_gte.trim() : '';
      const rawAirDateLte =
        typeof req.query.air_date_lte === 'string' ? req.query.air_date_lte.trim() : '';
      const rawAirDateGte =
        typeof req.query.air_date_gte === 'string' ? req.query.air_date_gte.trim() : '';
      if (
        (rawDateLte && !dateRegex.test(rawDateLte)) ||
        (rawDateGte && !dateRegex.test(rawDateGte)) ||
        (rawAirDateLte && !dateRegex.test(rawAirDateLte)) ||
        (rawAirDateGte && !dateRegex.test(rawAirDateGte))
      ) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid date filter format.' });
        return;
      }

      const rawMinVotes =
        typeof req.query.min_votes === 'string' ? req.query.min_votes.trim() : '';
      let minVotes: number | null = null;
      if (rawMinVotes) {
        minVotes = parsePositiveInt(rawMinVotes, 0, 10000);
        if (minVotes === null) {
          res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid min_votes filter.' });
          return;
        }
      }

      const rawSort = typeof req.query.sort_by === 'string' ? req.query.sort_by : 'popularity.desc';
      const sortBy = VALID_SORT_OPTIONS.has(rawSort) ? rawSort : 'popularity.desc';

      const params: Record<string, string> = {
        language: 'en-US',
        include_adult: 'false',
        sort_by: sortBy,
        page,
      };
      if (rawGenres) {
        params.with_genres = rawGenres;
      }
      if (rawLang) {
        params.with_original_language = rawLang;
      }
      if (rawOriginCountry) {
        params.with_origin_country = rawOriginCountry;
      }
      if (rawDateLte) {
        params[mediaType === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte'] =
          rawDateLte;
      }
      if (rawDateGte) {
        params[mediaType === 'movie' ? 'primary_release_date.gte' : 'first_air_date.gte'] =
          rawDateGte;
      }
      if (mediaType === 'tv') {
        if (rawAirDateLte) {
          params['air_date.lte'] = rawAirDateLte;
        }
        if (rawAirDateGte) {
          params['air_date.gte'] = rawAirDateGte;
        }
      }
      if (minVotes !== null) {
        params['vote_count.gte'] = String(minVotes);
      } else if (sortBy === 'vote_average.desc') {
        params['vote_count.gte'] = '150';
      }

      const data = await fetchFromTmdb(`/discover/${mediaType}`, params);
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/genres/:mediaType', async (req: Request, res: Response) => {
    try {
      const { mediaType } = req.params;
      if (mediaType !== 'movie' && mediaType !== 'tv') {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid mediaType.' });
        return;
      }
      const data = await fetchFromTmdb(
        `/genre/${mediaType}/list`,
        { language: 'en-US' },
        60 * 60 * 1000
      );
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/movie/:id', async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        res.status(400).json({ code: 'INVALID_ID', error: 'Invalid movie ID.' });
        return;
      }
      const data = await fetchFromTmdb(
        `/movie/${id}`,
        {
          language: 'en-US',
          append_to_response: 'credits,recommendations,videos',
        },
        2 * 60 * 1000
      );
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/tv/:id/season/:seasonNumber', async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      const seasonNumber = parsePositiveInt(req.params.seasonNumber, 0, 500);
      if (!id || seasonNumber === null) {
        res.status(400).json({ code: 'INVALID_PARAM', error: 'Invalid TV ID or season number.' });
        return;
      }
      const data = await fetchFromTmdb(
        `/tv/${id}/season/${seasonNumber}`,
        { language: 'en-US' },
        2 * 60 * 1000
      );
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.get('/api/tmdb/search/multi', async (req: Request, res: Response) => {
    try {
      const rawQuery = typeof req.query.query === 'string' ? req.query.query.trim() : '';
      if (!rawQuery) {
        res.json({ page: 1, results: [], total_pages: 0, total_results: 0 });
        return;
      }
      if (rawQuery.length > 200) {
        res.status(400).json({ code: 'INVALID_QUERY', error: 'Search query is too long.' });
        return;
      }
      const page = parsePage(req.query.page);
      const data = await fetchFromTmdb(
        '/search/multi',
        {
          query: rawQuery,
          language: 'en-US',
          include_adult: 'false',
          page,
        },
        60 * 1000
      );
      res.json(data);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ code: 'API_NOT_FOUND', error: 'API endpoint not found.' });
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Marquee streaming server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
