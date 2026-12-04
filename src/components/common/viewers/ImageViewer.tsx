import React, { useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';

interface ImageViewerProps {
  base64: string;
  mimeType: string;
  name: string;
}

export const ImageViewer: React.FC<ImageViewerProps> = ({ base64, mimeType, name }) => {
  const [zoom, setZoom] = useState<number>(100);
  const src = `data:${mimeType || 'image/png'};base64,${base64}`;

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center justify-between border-b border-white/10 pb-2 text-[12px] text-white/60">
        <span>Zoom: {zoom}%</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(25, z - 25))}
            className="flex h-7 items-center gap-1 rounded border border-white/15 px-2 text-white/80 hover:bg-white/10"
            title="Zoom out"
          >
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            onClick={() => setZoom(100)}
            className="flex h-7 items-center gap-1 rounded border border-white/15 px-2 text-white/80 hover:bg-white/10"
            title="Reset zoom"
          >
            <RotateCcw size={13} />
            <span>Fit</span>
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(400, z + 25))}
            className="flex h-7 items-center gap-1 rounded border border-white/15 px-2 text-white/80 hover:bg-white/10"
            title="Zoom in"
          >
            <ZoomIn size={13} />
          </button>
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center overflow-auto rounded-control border border-white/10 bg-[#0b0b0d] p-4">
        <img
          src={src}
          alt={name}
          style={{ width: zoom === 100 ? 'auto' : `${zoom}%`, maxHeight: zoom === 100 ? '100%' : 'none' }}
          className="max-w-full rounded object-contain"
        />
      </div>
    </div>
  );
};

export default ImageViewer;
