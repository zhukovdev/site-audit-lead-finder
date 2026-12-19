import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { FilterSettings } from '../../shared/types';

interface SettingsModalProps {
  open: boolean;
  settings: FilterSettings;
  onClose: () => void;
  onRecalculate: (next: FilterSettings) => Promise<void>;
}

export function SettingsModal({ open, settings, onClose, onRecalculate }: SettingsModalProps) {
  const [minReviews, setMinReviews] = useState(String(settings.minReviews));
  const [maxReviews, setMaxReviews] = useState(String(settings.maxReviews));
  const [minRating, setMinRating] = useState(String(settings.minRating));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setMinReviews(String(settings.minReviews));
      setMaxReviews(String(settings.maxReviews));
      setMinRating(String(settings.minRating));
    }
  }, [open, settings]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onRecalculate({
        minReviews: Math.max(0, Number(minReviews) || 0),
        maxReviews: Math.max(1, Number(maxReviews) || 800),
        minRating: Math.min(5, Math.max(0, Number(minRating.replace(',', '.')) || 0)),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-[#111113] border border-[#27272A] rounded-[6px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-11 px-4 border-b border-[#27272A] flex items-center justify-between">
          <span className="text-[13px] font-medium text-[#FAFAFA]">Пороги пред-отсева</span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center w-7 h-7 rounded-[4px] text-[#A1A1AA] hover:text-[#FAFAFA]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3 text-[12px]">
          <div className="space-y-1">
            <label className="block text-[#A1A1AA]">Минимум отзывов</label>
            <input
              type="number"
              min={0}
              value={minReviews}
              onChange={(e) => setMinReviews(e.target.value)}
              className="w-full h-8 px-2.5 rounded-[4px] bg-[#09090B] border border-[#27272A] font-mono tabular-nums text-[#FAFAFA] focus:outline-none focus:border-[#71717A]"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[#A1A1AA]">Максимум отзывов (выше — крупные сети)</label>
            <input
              type="number"
              min={1}
              value={maxReviews}
              onChange={(e) => setMaxReviews(e.target.value)}
              className="w-full h-8 px-2.5 rounded-[4px] bg-[#09090B] border border-[#27272A] font-mono tabular-nums text-[#FAFAFA] focus:outline-none focus:border-[#71717A]"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[#A1A1AA]">Минимальный рейтинг (0 – 5)</label>
            <input
              type="number"
              step="0.1"
              min={0}
              max={5}
              value={minRating}
              onChange={(e) => setMinRating(e.target.value)}
              className="w-full h-8 px-2.5 rounded-[4px] bg-[#09090B] border border-[#27272A] font-mono tabular-nums text-[#FAFAFA] focus:outline-none focus:border-[#71717A]"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-[4px] bg-[#09090B] border border-[#27272A] text-[#A1A1AA] hover:text-[#FAFAFA]"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-8 px-3 rounded-[4px] bg-[#FAFAFA] text-[#09090B] font-medium hover:bg-[#E4E4E7] disabled:opacity-50"
            >
              {saving ? 'Пересчёт...' : 'Пересчитать корзины'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
