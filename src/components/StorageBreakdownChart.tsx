import React from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { CategoryUsage } from '../types';
import { formatBytes } from '../utils/format';

interface StorageBreakdownChartProps {
  categoryUsage: Record<string, CategoryUsage>;
  totalQuotaBytes: number;
  selectedCategory: string;
  onSelectCategory: (category: 'All' | 'Documents' | 'Images' | 'Videos' | 'Code & Archives') => void;
}

const CATEGORY_META: Array<{
  key: 'Documents' | 'Images' | 'Videos' | 'Code & Archives';
  color: string;
}> = [
  { key: 'Documents', color: '#059669' },
  { key: 'Images', color: '#2563EB' },
  { key: 'Videos', color: '#D97706' },
  { key: 'Code & Archives', color: '#475569' },
];

interface ChartDatum {
  name: 'Documents' | 'Images' | 'Videos' | 'Code & Archives';
  value: number;
  count: number;
  color: string;
  pct: number;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ChartDatum }>;
}

const CustomChartTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  return (
    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 shadow-sm text-xs">
      <p className="font-semibold text-slate-900">{item.name}</p>
      <p className="text-slate-600 font-mono tabular-nums mt-0.5">
        {formatBytes(item.value)} · {item.pct.toFixed(1)}% · {item.count}{' '}
        {item.count === 1 ? 'file' : 'files'}
      </p>
    </div>
  );
};

export const StorageBreakdownChart: React.FC<StorageBreakdownChartProps> = ({
  categoryUsage,
  totalQuotaBytes,
  selectedCategory,
  onSelectCategory,
}) => {
  const activeTotalBytes = CATEGORY_META.reduce(
    (sum, item) => sum + (categoryUsage[item.key]?.bytes || 0),
    0
  );

  const chartData: ChartDatum[] = CATEGORY_META.map((item) => {
    const usage = categoryUsage[item.key] || { count: 0, bytes: 0 };
    const pct = activeTotalBytes > 0 ? (usage.bytes / activeTotalBytes) * 100 : 0;
    return {
      name: item.key,
      value: usage.bytes,
      count: usage.count,
      color: item.color,
      pct,
    };
  });

  const nonZeroData = chartData.filter((d) => d.value > 0);
  const quotaUsedPct = totalQuotaBytes > 0 ? (activeTotalBytes / totalQuotaBytes) * 100 : 0;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Storage Usage by File Type</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Active cloud objects across categories · Click a file type to filter the list below
          </p>
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-600">
          {formatBytes(activeTotalBytes)} of {formatBytes(totalQuotaBytes)} ({quotaUsedPct.toFixed(1)}%)
        </span>
      </div>

      {nonZeroData.length === 0 ? (
        <div className="py-10 text-center space-y-1">
          <p className="text-sm font-semibold text-slate-800">No active files stored yet</p>
          <p className="text-xs text-slate-500">
            Upload documents, images, videos, or archives to view your storage distribution chart.
          </p>
        </div>
      ) : (
        <div className="pt-4 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
          {/* Pie / Donut Chart */}
          <div className="md:col-span-5 h-48 relative">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={nonZeroData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={76}
                  paddingAngle={2}
                  stroke="#ffffff"
                  strokeWidth={2}
                  onClick={(_data, index) => {
                    const entry = nonZeroData[index];
                    if (entry) {
                      onSelectCategory(selectedCategory === entry.name ? 'All' : entry.name);
                    }
                  }}
                  className="cursor-pointer focus:outline-none"
                >
                  {nonZeroData.map((entry) => (
                    <Cell
                      key={entry.name}
                      fill={entry.color}
                      opacity={
                        selectedCategory === 'All' || selectedCategory === entry.name ? 1 : 0.35
                      }
                    />
                  ))}
                </Pie>
                <Tooltip content={<CustomChartTooltip />} />
              </PieChart>
            </ResponsiveContainer>

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-[11px] font-medium text-slate-500">Active</span>
              <span className="text-xs font-bold text-slate-900 font-mono tabular-nums">
                {formatBytes(activeTotalBytes)}
              </span>
            </div>
          </div>

          {/* Interactive Category Breakdown Table */}
          <div className="md:col-span-7 divide-y divide-slate-100">
            {chartData.map((item) => {
              const isSelected = selectedCategory === item.name;
              return (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => onSelectCategory(isSelected ? 'All' : item.name)}
                  className={`w-full py-2.5 px-3 flex items-center justify-between gap-4 text-xs rounded-lg transition-colors cursor-pointer ${
                    isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="font-semibold text-slate-900 truncate">{item.name}</span>
                  </span>

                  <span className="flex items-center gap-4 font-mono tabular-nums shrink-0">
                    <span className="text-slate-500">
                      {item.count} {item.count === 1 ? 'file' : 'files'}
                    </span>
                    <span className="text-slate-800 font-medium w-20 text-right">
                      {formatBytes(item.value)}
                    </span>
                    <span className="text-slate-500 w-12 text-right">
                      {item.pct.toFixed(1)}%
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
