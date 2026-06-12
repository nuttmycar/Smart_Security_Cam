import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../utils/api';

const RECENT_SEARCHES_KEY = 'ssc_recent_detection_searches';

export default function SearchPage() {
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [imageErrors, setImageErrors] = useState({});
  const [previewImage, setPreviewImage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState(null);

  // Filters
  const [cameras, setCameras] = useState([]);
  const [selectedCamera, setSelectedCamera] = useState('');
  const [selectedType, setSelectedType] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Pagination
  const [page, setPage] = useState(1);
  const itemsPerPage = 12;
  const totalPages = Math.ceil(results.length / itemsPerPage);
  const paginatedResults = results.slice((page - 1) * itemsPerPage, page * itemsPerPage);

  // Load cameras on mount
  useEffect(() => {
    loadCameras();
  }, []);

  useEffect(() => {
    setImageErrors({});
  }, [results]);

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        setPreviewImage(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function resolveImageUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
    if (raw.startsWith('/ssc_image/') || raw.startsWith('/uploads/')) return raw;
    if (raw.startsWith('/')) return raw;
    return `/ssc_image/${raw}`;
  }

  function getImageCandidates(detection) {
    const candidates = [
      resolveImageUrl(detection?.image_crop),
      resolveImageUrl(detection?.image_scene)
    ].filter(Boolean);
    return [...new Set(candidates)];
  }

  async function loadCameras() {
    try {
      const response = await api.get('/cameras');
      setCameras(response.data || []);
    } catch (error) {
      console.error('Failed to load cameras:', error);
    }
  }

  async function runSearch(rawQuery, overrides = {}) {
    const searchQuery = String(rawQuery || '').trim();

    if (!searchQuery) {
      setError('Please enter a search query');
      return;
    }

    setLoading(true);
    setError(null);
    setPage(1);

    try {
      const params = {
        query: searchQuery,
        ...(overrides.selectedCamera && { camera_id: overrides.selectedCamera }),
        ...(overrides.selectedType && { type: overrides.selectedType }),
        ...(overrides.fromDate && { from: overrides.fromDate }),
        ...(overrides.toDate && { to: overrides.toDate })
      };

      const response = await api.get('/search/ai', { params });

      setResults(response.data.results || []);
      setSearched(true);
      saveRecentSearch({
        query: searchQuery,
        selectedCamera: overrides.selectedCamera || '',
        selectedType: overrides.selectedType || '',
        fromDate: overrides.fromDate || '',
        toDate: overrides.toDate || '',
        total: response.data.results?.length || 0,
      });

      if (response.data.results.length === 0) {
        setError(`No results found for "${searchQuery}". Try a different query.`);
      }
    } catch (error) {
      console.error('Search failed:', error);
      setError(error.response?.data?.message || 'Search failed. Please try again.');
      setResults([]);
    } finally {
      setLoading(false);
    }
  }

  function saveRecentSearch(entry) {
    try {
      const current = JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY) || '[]');
      const nextEntry = {
        ...entry,
        savedAt: new Date().toISOString(),
      };
      const deduped = current.filter((item) => !(
        item.query === nextEntry.query &&
        item.selectedCamera === nextEntry.selectedCamera &&
        item.selectedType === nextEntry.selectedType &&
        item.fromDate === nextEntry.fromDate &&
        item.toDate === nextEntry.toDate
      ));
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify([nextEntry, ...deduped].slice(0, 6)));
    } catch (_) {}
  }

  async function handleSearch(e) {
    e.preventDefault();
    await runSearch(query, { selectedCamera, selectedType, fromDate, toDate });
  }

  useEffect(() => {
    const presetQuery = searchParams.get('q') || '';
    const presetType = searchParams.get('type') || '';
    const presetCamera = searchParams.get('camera') || '';
    const presetFrom = searchParams.get('from') || '';
    const presetTo = searchParams.get('to') || '';

    if (!presetQuery) return;

    setQuery(presetQuery);
    setSelectedType(presetType);
    setSelectedCamera(presetCamera);
    setFromDate(presetFrom);
    setToDate(presetTo);
    runSearch(presetQuery, {
      selectedType: presetType,
      selectedCamera: presetCamera,
      fromDate: presetFrom,
      toDate: presetTo,
    });
  }, [searchParams]);

  function clearFilters() {
    setSelectedCamera('');
    setSelectedType('');
    setFromDate('');
    setToDate('');
    setQuery('');
    setResults([]);
    setSearched(false);
    setError(null);
    setPage(1);
  }

  const objectTypes = [
    { value: 'human', label: '👤 Person' },
    { value: 'vehicle', label: '🚗 Vehicle' },
    { value: 'animal', label: '🐕 Animal' }
  ];

  return (
    <div className="min-h-screen" style={{ backgroundColor: 'var(--app-bg)', color: 'var(--app-text)' }}>
      {/* Header */}
      <div className="sticky top-0 z-50 app-card border-x-0 border-t-0 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 py-6 sm:px-6 lg:px-8">
          <h1 className="text-3xl font-bold">🤖 AI Search</h1>
          <p className="app-muted mt-1">Search detections by natural language</p>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 py-8 sm:px-6 lg:px-8">
        {/* Search Box */}
        <form onSubmit={handleSearch} className="mb-8">
          <div className="app-card rounded-lg shadow-md p-6">
            <div className="mb-6">
              <label htmlFor="query" className="block text-sm font-medium app-muted mb-2">
                What are you looking for?
              </label>
              <input
                id="query"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder='e.g., "person wearing white shirt" or "white vehicle"'
                className="w-full px-4 py-3 app-input rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-lg"
              />
              <p className="text-xs app-muted mt-2">
                💡 Try: "person with backpack", "red car", "wearing hat", "vehicle plate visible", etc.
              </p>
            </div>

            {/* Filters */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
              <div>
                <label htmlFor="camera" className="block text-sm font-medium app-muted mb-1">
                  Camera
                </label>
                <select
                  id="camera"
                  value={selectedCamera}
                  onChange={(e) => setSelectedCamera(e.target.value)}
                  className="w-full px-3 py-2 app-input rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                >
                  <option value="">All Cameras</option>
                  {cameras.map(cam => (
                    <option key={cam.id} value={cam.id}>{cam.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="type" className="block text-sm font-medium app-muted mb-1">
                  Type
                </label>
                <select
                  id="type"
                  value={selectedType}
                  onChange={(e) => setSelectedType(e.target.value)}
                  className="w-full px-3 py-2 app-input rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                >
                  <option value="">All Types</option>
                  {objectTypes.map(type => (
                    <option key={type.value} value={type.value}>{type.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="fromDate" className="block text-sm font-medium app-muted mb-1">
                  From Date
                </label>
                <input
                  id="fromDate"
                  type="datetime-local"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="w-full px-3 py-2 app-input rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                />
              </div>

              <div>
                <label htmlFor="toDate" className="block text-sm font-medium app-muted mb-1">
                  To Date
                </label>
                <input
                  id="toDate"
                  type="datetime-local"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="w-full px-3 py-2 app-input rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                />
              </div>
            </div>

            {/* Buttons */}
            <div className="flex gap-3">
              <button
                type="submit"
                disabled={loading}
                className="px-6 py-2 app-btn-primary font-medium rounded-lg disabled:opacity-50 transition"
              >
                {loading ? 'Searching...' : 'Search'}
              </button>
              <button
                type="button"
                onClick={clearFilters}
                className="px-6 py-2 app-btn-secondary font-medium rounded-lg transition"
              >
                Clear
              </button>
            </div>
          </div>
        </form>

        {/* Error Message */}
        {error && (
          <div className="mb-6 p-4 rounded-lg" style={{ backgroundColor: 'var(--app-danger-bg)', border: '1px solid var(--app-danger-border)', color: 'var(--app-danger-text)' }}>
            <p className="font-medium">⚠️ {error}</p>
          </div>
        )}

        {/* Results Summary */}
        {searched && !loading && (
          <div className="mb-6">
            <div className="inline-block px-4 py-2 rounded-full text-sm font-medium" style={{ backgroundColor: 'var(--app-pill-bg)', color: 'var(--app-pill-text)' }}>
              {results.length === 0
                ? 'No results'
                : `Found ${results.length} ${results.length === 1 ? 'result' : 'results'}`}
            </div>
          </div>
        )}

        {/* Results Grid */}
        {paginatedResults.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
            {paginatedResults.map((result) => {
              const candidates = getImageCandidates(result.detection);
              const imageState = imageErrors[result.detection_id];
              const isNoImage = imageState === -1 || candidates.length === 0;
              const currentIndex = typeof imageState === 'number' && imageState >= 0 ? imageState : 0;
              const currentSrc = !isNoImage ? candidates[currentIndex] : '';
              const canPreview = Boolean(currentSrc);

              return (
                <div
                  key={result.detection_id}
                  className="app-card rounded-lg shadow-md overflow-hidden transition"
                >
                  {/* Image */}
                  <div className="relative app-card-soft aspect-video">
                    {canPreview ? (
                      <img
                        src={currentSrc}
                        alt={result.detection.display_label}
                        className="w-full h-full object-cover cursor-zoom-in"
                        title="Click to view full image"
                        onClick={() => setPreviewImage(currentSrc)}
                        onError={() => {
                          setImageErrors((prev) => {
                            const nextIndex = currentIndex + 1;
                            if (nextIndex < candidates.length) {
                              return { ...prev, [result.detection_id]: nextIndex };
                            }
                            return { ...prev, [result.detection_id]: -1 };
                          });
                        }}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center app-muted">
                        No Image
                      </div>
                    )}
                    {/* Score Badge */}
                    <div className="absolute top-2 right-2 bg-green-500 text-white px-2 py-1 rounded text-xs font-bold">
                      {(result.score * 100).toFixed(0)}%
                    </div>
                  </div>

                  {/* Content */}
                  <div className="p-4">
                    {/* Object Type */}
                    <div className="mb-2">
                      {result.detection.object_type === 'human' && <span className="inline-block px-2 py-1 bg-blue-900/40 text-blue-200 text-xs rounded font-medium">👤 Person</span>}
                      {result.detection.object_type === 'vehicle' && <span className="inline-block px-2 py-1 bg-purple-900/40 text-purple-200 text-xs rounded font-medium">🚗 Vehicle</span>}
                      {result.detection.object_type === 'animal' && <span className="inline-block px-2 py-1 bg-orange-900/40 text-orange-200 text-xs rounded font-medium">🐕 Animal</span>}
                    </div>

                    {/* Label */}
                    <h3 className="font-semibold text-sm truncate mb-1">
                      {result.detection.display_label}
                    </h3>

                    {/* Caption */}
                    {result.detection.search_caption && (
                      <p className="text-xs app-muted mb-3 line-clamp-2">
                        {result.detection.search_caption}
                      </p>
                    )}

                    {/* Match Reasons */}
                    <div className="mb-3">
                      {result.match_reasons.map((reason, idx) => (
                        <div key={idx} className="inline-block px-2 py-1 bg-yellow-900/40 text-yellow-200 text-xs rounded mr-1 mb-1">
                          ✓ {reason}
                        </div>
                      ))}
                    </div>

                    {/* Meta Info */}
                    <div className="text-xs app-muted space-y-1">
                      {result.detection.camera && (
                        <p>📍 {result.detection.camera.name}</p>
                      )}
                      {result.detection.captured_at && (
                        <p>🕐 {new Date(result.detection.captured_at).toLocaleString()}</p>
                      )}
                      <p>Confidence: {result.detection.confidence}%</p>
                    </div>

                    {/* View Button */}
                    <button
                      onClick={() => window.location.href = `/detections?view=${result.detection_id}`}
                      className="mt-3 w-full px-3 py-2 bg-blue-600 text-white text-sm font-medium rounded hover:bg-blue-700 transition"
                    >
                      View Details
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Empty State */}
        {searched && results.length === 0 && !loading && (
          <div className="text-center py-12">
            <div className="text-4xl mb-4">🔍</div>
            <h3 className="text-lg font-medium mb-2">No results found</h3>
            <p className="app-muted mb-6">
              Try adjusting your search query or filters
            </p>
            <button
              onClick={clearFilters}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            >
              New Search
            </button>
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <div className="flex justify-center py-12">
            <div className="text-center">
              <div className="inline-block animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mb-4"></div>
              <p className="app-muted font-medium">Searching...</p>
            </div>
          </div>
        )}

        {/* Pagination */}
        {results.length > itemsPerPage && (
          <div className="mt-8 flex justify-center items-center gap-2">
            <button
              onClick={() => setPage(Math.max(1, page - 1))}
              disabled={page === 1}
              className="px-3 py-2 app-btn-secondary rounded disabled:opacity-50"
            >
              ← Previous
            </button>
            <span className="px-4 py-2 text-sm app-muted">
              Page {page} of {totalPages}
            </span>
            <button
              onClick={() => setPage(Math.min(totalPages, page + 1))}
              disabled={page === totalPages}
              className="px-3 py-2 app-btn-secondary rounded disabled:opacity-50"
            >
              Next →
            </button>
          </div>
        )}

        {/* Image Preview */}
        {previewImage && (
          <div
            className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
            onClick={() => setPreviewImage(null)}
          >
            <img
              src={previewImage}
              alt="preview"
              className="max-w-[92vw] max-h-[92vh] object-contain rounded-lg shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
            <button
              onClick={() => setPreviewImage(null)}
              className="absolute top-4 right-4 text-white text-xl leading-none bg-gray-800 hover:bg-gray-700 rounded-full w-9 h-9 flex items-center justify-center"
            >
              x
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
