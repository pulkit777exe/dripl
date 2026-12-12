'use client';

import { useEffect, useState } from 'react';
import { LayoutTemplate } from 'lucide-react';
import type { DriplElement } from '@dripl/common';
import { exportToSvg } from '@/utils/export/vector';

export function ScenePreview({ elements }: { elements?: DriplElement[] }) {
  const [previewUrl, setPreviewUrl] = useState<string>();

  useEffect(() => {
    if (!elements?.length || typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(exportToSvg(elements, { padding: 12 }));
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [elements]);

  return (
    <div
      aria-hidden="true"
      className="flex aspect-[2/1] items-center justify-center border-b border-border bg-[#f3eee5] p-3"
    >
      {previewUrl ? (
        <div
          className="h-full w-full bg-contain bg-center bg-no-repeat"
          style={{ backgroundImage: `url("${previewUrl}")` }}
        />
      ) : (
        <LayoutTemplate size={28} className="text-[#75695c]" />
      )}
    </div>
  );
}
