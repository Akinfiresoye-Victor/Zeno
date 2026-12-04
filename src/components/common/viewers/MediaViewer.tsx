import React from 'react';

interface MediaViewerProps {
  kind: 'audio' | 'video';
  base64: string;
  mimeType: string;
}

export const MediaViewer: React.FC<MediaViewerProps> = ({ kind, base64, mimeType }) => {
  const src = `data:${mimeType};base64,${base64}`;
  return (
    <div className="flex h-full items-center justify-center rounded-control border border-white/12 bg-[#070709] p-6">
      {kind === 'audio' ? (
        <audio controls src={src} className="w-full max-w-lg" />
      ) : (
        <video controls src={src} className="max-h-full max-w-full rounded" />
      )}
    </div>
  );
};

export default MediaViewer;
