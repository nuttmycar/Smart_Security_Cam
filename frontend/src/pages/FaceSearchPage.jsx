import { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import api from '../utils/api';

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const b64 = raw.includes(',') ? raw.split(',')[1] : raw;
      resolve({ dataUrl: raw, base64: b64 });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function FaceSearchPage() {
  const [queryBase64, setQueryBase64] = useState('');
  const [queryPreview, setQueryPreview] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);
  const [error, setError] = useState('');
  const [cameras, setCameras] = useState([]);
  const [cameraId, setCameraId] = useState('');
  const [topK, setTopK] = useState(20);
  const [minScore, setMinScore] = useState(0.45);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [totalResults, setTotalResults] = useState(0);

  useEffect(() => {
    api.get('/cameras')
      .then(({ data }) => setCameras(data.data ?? data))
      .catch(() => setCameras([]));
  }, []);

  const handlePickImage = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await toBase64(file);
      setQueryBase64(parsed.base64);
      setQueryPreview(parsed.dataUrl);
      setError('');
    } catch (err) {
      setError(err.message || 'Unable to read image');
    }
    e.target.value = '';
  };

  const runSearch = async (pageNum = 1) => {
    if (!queryBase64) {
      setError('Please upload a query face image first');
      return;
    }

    setLoading(true);
    setError('');
    try {
      const { data } = await api.post('/face/search/by-image', {
        image_base64: queryBase64,
        top_k: Number(topK),
        page: pageNum,
        min_score: Number(minScore),
        camera_id: cameraId || undefined,
        from: from || undefined,
        to: to || undefined,
      });
      setResults(data.data ?? []);
      setTotalResults(data.total ?? 0);
      setPage(pageNum);
    } catch (err) {
      const status = err.response?.status;
      if (status === 413) {
        setError('Image is too large. Please use a smaller image and try again.');
      } else {
        setError(err.response?.data?.message || err.message);
      }
      setResults([]);
      setTotalResults(0);
    } finally {
      setLoading(false);
    }
  };

  const scoreLabel = useMemo(() => `${Math.round((minScore || 0) * 100)}%`, [minScore]);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-bold">AI Face Search</h1>

      <div className="app-card rounded-xl p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-3">
          <label className="text-sm text-gray-300 block">Query Face Image</label>
          <input type="file" accept="image/*" onChange={handlePickImage} className="text-sm text-gray-400" />
          <div className="rounded-lg border border-gray-800 bg-gray-950/60 p-3 w-full min-h-48 flex items-center justify-center">
            {queryPreview
              ? <img src={queryPreview} alt="query" className="max-h-56 rounded-lg object-contain" />
              : <p className="text-xs text-gray-600">Upload a face image to start search</p>}
          </div>
        </div>

        <div className="space-y-3">
          <p className="text-sm text-gray-300">Search Filters</p>
          <div>
            <label className="text-xs app-muted block mb-1">Camera</label>
            <select
              value={cameraId}
              onChange={(e) => setCameraId(e.target.value)}
              className="app-input rounded-lg px-3 py-2 text-sm w-full"
            >
              <option value="">All cameras</option>
              {cameras.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs app-muted block mb-1">Top K</label>
              <input
                type="number"
                value={topK}
                min={1}
                max={100}
                onChange={(e) => setTopK(e.target.value)}
                className="app-input rounded-lg px-3 py-2 text-sm w-full"
              />
            </div>
            <div>
              <label className="text-xs app-muted block mb-1">Min similarity ({scoreLabel})</label>
              <input
                type="number"
                step="0.01"
                min={0}
                max={1}
                value={minScore}
                onChange={(e) => setMinScore(e.target.value)}
                className="app-input rounded-lg px-3 py-2 text-sm w-full"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs app-muted block mb-1">From</label>
              <input
                type="datetime-local"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="app-input rounded-lg px-3 py-2 text-sm w-full"
              />
            </div>
            <div>
              <label className="text-xs app-muted block mb-1">To</label>
              <input
                type="datetime-local"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="app-input rounded-lg px-3 py-2 text-sm w-full"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => runSearch(1)}
            disabled={loading || !queryBase64}
            className="app-btn-primary px-4 py-2 rounded-lg disabled:opacity-50 text-sm"
          >
            {loading ? 'Searching...' : 'Search Similar Faces'}
          </button>
          {error && <p className="text-sm text-red-400">{error}</p>}
        </div>
      </div>

      <div className="app-card rounded-xl p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-gray-300">Results</h2>
          <span className="text-xs text-gray-500">{results.length} matches (page {page})</span>
        </div>

        {results.length === 0 && <p className="text-xs text-gray-600">No results yet</p>}

        {results.length > 0 && (
          <div className="flex items-center gap-2 mb-3">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => runSearch(page - 1)}
              className="px-3 py-1 rounded text-xs bg-gray-700 hover:bg-gray-600 disabled:opacity-40"
            >
              ← Prev
            </button>
            <span className="text-xs text-gray-400">Page {page}</span>
            <button
              type="button"
              disabled={results.length < Number(topK) || loading}
              onClick={() => runSearch(page + 1)}
              className="px-3 py-1 rounded text-xs bg-gray-700 hover:bg-gray-600 disabled:opacity-40"
            >
              Next →
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {results.map((row) => (
            <div key={row.id} className="rounded-lg border border-gray-800 bg-gray-950/60 p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-gray-400">Event #{row.id}</span>
                <span className="text-xs px-2 py-0.5 rounded bg-blue-900/50 text-blue-300">
                  similarity {(Number(row.similarity || 0) * 100).toFixed(1)}%
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 mb-2">
                <div>
                  <p className="text-[11px] text-gray-500 mb-1">Face</p>
                  <div className="w-full aspect-video rounded bg-gray-800 overflow-hidden">
                    {row.image_face
                      ? <img src={row.image_face} alt="face" className="w-full h-full object-cover" />
                      : <div className="w-full h-full flex items-center justify-center text-gray-600 text-xs">No face image</div>}
                  </div>
                </div>
                <div>
                  <p className="text-[11px] text-gray-500 mb-1">Scene</p>
                  <div className="w-full aspect-video rounded bg-gray-800 overflow-hidden">
                    {row.image_scene
                      ? <img src={row.image_scene} alt="scene" className="w-full h-full object-cover" />
                      : <div className="w-full h-full flex items-center justify-center text-gray-600 text-xs">No scene image</div>}
                  </div>
                </div>
              </div>
              <div className="text-xs text-gray-400 flex flex-wrap gap-x-3 gap-y-1">
                <span>Person: {row.person?.name || 'Unknown'}</span>
                <span>Camera: {row.camera?.name || `#${row.camera_id}`}</span>
                <span>Conf: {row.confidence}%</span>
                <span>{dayjs(row.captured_at).format('YYYY-MM-DD HH:mm:ss')}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
