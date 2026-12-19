import { useRef, useState } from 'react';
import { FileJson, Upload, X } from 'lucide-react';
import type { ImportResult } from '../../shared/types';

interface ImportModalProps {
  open: boolean;
  importing: boolean;
  result: ImportResult | null;
  error: string | null;
  onClose: () => void;
  onUploadFiles: (files: File[]) => void;
}

export function ImportModal({
  open,
  importing,
  result,
  error,
  onClose,
  onUploadFiles,
}: ImportModalProps) {
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleFileList = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const files = Array.from(list).filter((f) => f.name.toLowerCase().endsWith('.json'));
    if (files.length > 0) {
      onUploadFiles(files);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-[#111113] border border-[#27272A] rounded-[6px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-11 px-4 border-b border-[#27272A] flex items-center justify-between">
          <span className="text-[13px] font-medium text-[#FAFAFA]">
            Импорт JSON из Serper.dev (Google Maps)
          </span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center w-7 h-7 rounded-[4px] text-[#A1A1AA] hover:text-[#FAFAFA]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              handleFileList(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            className={`border border-dashed rounded-[4px] p-6 text-center cursor-pointer transition-colors ${
              dragOver
                ? 'border-[#FAFAFA] bg-[#18181B]'
                : 'border-[#27272A] bg-[#09090B] hover:border-[#3F3F46]'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".json,application/json"
              multiple
              className="hidden"
              onChange={(e) => {
                handleFileList(e.target.files);
                e.target.value = '';
              }}
            />
            <FileJson className="w-6 h-6 text-[#A1A1AA] mx-auto" />
            <p className="mt-2 text-[13px] font-medium text-[#FAFAFA]">
              {importing
                ? 'Импорт и дедупликация...'
                : 'Перетащите .json файлы сюда или нажмите для выбора'}
            </p>
            <p className="mt-1 text-[11px] text-[#71717A]">
              Поддерживаются одиночные ответы {'{ searchParameters, places }'} и mini-batch массивы.
            </p>
            <div className="mt-3">
              <span className="inline-flex items-center gap-1.5 h-7 px-3 rounded-[4px] bg-[#FAFAFA] text-[#09090B] text-[12px] font-medium">
                <Upload className="w-3.5 h-3.5" />
                Выбрать файлы
              </span>
            </div>
          </div>

          {error && (
            <div className="p-2.5 rounded-[4px] bg-[#450A0A] border border-[#7F1D1D] text-[12px] text-[#EF4444]">
              {error}
            </div>
          )}

          {result && (
            <div className="border border-[#27272A] rounded-[4px] bg-[#09090B] p-3 space-y-2 text-[12px]">
              <div className="flex items-center justify-between">
                <span className="text-[#A1A1AA]">Файлов обработано</span>
                <span className="font-mono tabular-nums text-[#FAFAFA]">
                  {result.filesProcessed}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#A1A1AA]">Найдено записей</span>
                <span className="font-mono tabular-nums text-[#FAFAFA]">
                  {result.totalParsed}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#A1A1AA]">Импортировано новых</span>
                <span className="font-mono tabular-nums text-[#10B981]">
                  {result.imported}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#A1A1AA]">Пропущено дублей</span>
                <span className="font-mono tabular-nums text-[#A1A1AA]">
                  {result.duplicatesSkipped}
                </span>
              </div>

              <div className="pt-2 border-t border-[#27272A] grid grid-cols-2 gap-1.5 text-[11px]">
                <div className="flex justify-between px-2 py-1 rounded-[4px] bg-[#111113] border border-[#27272A]">
                  <span className="text-[#71717A]">На аудит (target)</span>
                  <span className="font-mono tabular-nums text-[#FAFAFA]">
                    {result.byBucket.target}
                  </span>
                </div>
                <div className="flex justify-between px-2 py-1 rounded-[4px] bg-[#111113] border border-[#27272A]">
                  <span className="text-[#71717A]">Без сайта</span>
                  <span className="font-mono tabular-nums text-[#FAFAFA]">
                    {result.byBucket.no_website}
                  </span>
                </div>
                <div className="flex justify-between px-2 py-1 rounded-[4px] bg-[#111113] border border-[#27272A]">
                  <span className="text-[#71717A]">Крупные сети</span>
                  <span className="font-mono tabular-nums text-[#71717A]">
                    {result.byBucket.filtered_big}
                  </span>
                </div>
                <div className="flex justify-between px-2 py-1 rounded-[4px] bg-[#111113] border border-[#27272A]">
                  <span className="text-[#71717A]">Мелкие / низк. рейтинг</span>
                  <span className="font-mono tabular-nums text-[#71717A]">
                    {result.byBucket.filtered_small}
                  </span>
                </div>
              </div>

              {result.errors.length > 0 && (
                <div className="pt-2 border-t border-[#27272A] space-y-1">
                  {result.errors.map((errItem, idx) => (
                    <p key={idx} className="text-[11px] font-mono text-[#EF4444]">
                      {errItem}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
