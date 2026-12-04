import React from 'react';
import { Folder, File } from 'lucide-react';

interface ArchiveEntry {
  name: string;
  size_bytes: number;
  compressed_bytes: number;
  is_dir: boolean;
}

export const ArchiveViewer: React.FC<{ entries: ArchiveEntry[] }> = ({ entries }) => {
  return (
    <div className="flex-1 overflow-auto rounded-control border border-white/12">
      <table className="w-full border-collapse text-left text-[12px]">
        <thead className="sticky top-0 bg-[#111114] text-white/60">
          <tr>
            <th className="border-b border-white/10 px-3 py-2">Path</th>
            <th className="border-b border-white/10 px-3 py-2 text-right">Size</th>
            <th className="border-b border-white/10 px-3 py-2 text-right">Compressed</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry, idx) => (
            <tr key={idx} className="border-b border-white/8 hover:bg-white/[0.03]">
              <td className="flex items-center gap-2 px-3 py-1.5 font-mono text-white/85">
                {entry.is_dir ? <Folder size={13} className="text-acid-400" /> : <File size={13} className="text-white/45" />}
                <span>{entry.name}</span>
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums text-white/55">
                {entry.is_dir ? '—' : `${(entry.size_bytes / 1024).toFixed(1)} KB`}
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums text-white/45">
                {entry.is_dir ? '—' : `${(entry.compressed_bytes / 1024).toFixed(1)} KB`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export default ArchiveViewer;
