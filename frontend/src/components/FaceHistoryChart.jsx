import { useEffect, useState } from 'react';
import api from '../utils/api';

/**
 * Simple bar chart showing face events per time bucket (hour or day)
 */
export default function FaceHistoryChart({ cameraId, from, to }) {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const fetchChartData = async () => {
      if (!from || !to) return;
      setLoading(true);
      setError('');
      try {
        const params = { from, to, period: 'day' };
        if (cameraId) params.camera_id = cameraId;
        const { data: result } = await api.get('/face/chart', { params });
        setData(result.data || []);
      } catch (err) {
        setError(err.response?.data?.message || 'Failed to load chart data');
      } finally {
        setLoading(false);
      }
    };
    fetchChartData();
  }, [cameraId, from, to]);

  if (loading) return <div className="app-card rounded-xl p-4 text-center text-gray-500">Loading chart...</div>;
  if (error) return <div className="app-card rounded-xl p-4 text-center text-red-500 text-xs">{error}</div>;
  if (!data.length) return <div className="app-card rounded-xl p-4 text-center text-gray-500">No data for selected period</div>;

  const maxCount = Math.max(...data.map(d => d.count), 1);
  const chartHeight = 150;

  return (
    <div className="app-card rounded-xl p-4">
      <h3 className="text-sm font-semibold text-gray-300 mb-3">Face Events Over Time</h3>
      <div className="flex items-end gap-1 justify-between" style={{ height: chartHeight }}>
        {data.map((item, idx) => {
          const barHeight = (item.count / maxCount) * chartHeight;
          const label = item.time_bucket.slice(0, 10);
          return (
            <div key={idx} className="flex flex-col items-center gap-1 flex-1">
              <div
                className="w-full bg-blue-600 hover:bg-blue-500 rounded-t transition-colors"
                style={{ height: barHeight || 2, minHeight: 2 }}
                title={`${label}: ${item.count} events`}
              />
              <div className="text-xs text-gray-500 truncate w-full text-center">{label}</div>
              <div className="text-xs font-semibold text-gray-300">{item.count}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
