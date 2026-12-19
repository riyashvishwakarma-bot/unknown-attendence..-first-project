import React, { useCallback, useEffect, useState } from 'react';
import { Upload, Eye, Download, Sparkles } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { NotesLeaderboardEntry, UserProfile } from '../types.ts';
import { Avatar, EmptyState, SectionCard } from './ui.tsx';

export function NotesLeaderboardView({
  user,
  notify,
}: {
  user: UserProfile;
  notify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [scope, setScope] = useState<'college' | 'division'>('college');
  const [entries, setEntries] = useState<NotesLeaderboardEntry[]>([]);
  const [points, setPoints] = useState({
    upload: 10,
    view: 3,
    download: 2,
    share_setup: 2,
    helpfulOwnerBonus: 4,
  });
  const [loading, setLoading] = useState(true);

  const loadLeaderboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        entries: NotesLeaderboardEntry[];
        points: typeof points;
      }>(`/api/notes/leaderboard?scope=${scope}`);
      setEntries(res.entries);
      if (res.points) setPoints(res.points);
    } catch (err: any) {
      notify(err?.message || 'Could not load notes leaderboard.', 'error');
    } finally {
      setLoading(false);
    }
  }, [scope, notify]);

  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  const top3 = entries.slice(0, 3);
  const podiumSlots = [
    top3[1] ? { entry: top3[1], place: 2, heightClass: 'h-24', barClass: 'bg-slate-200 dark:bg-slate-800' } : null,
    top3[0] ? { entry: top3[0], place: 1, heightClass: 'h-32', barClass: 'bg-blue-600 text-white' } : null,
    top3[2] ? { entry: top3[2], place: 3, heightClass: 'h-20', barClass: 'bg-sky-100 dark:bg-slate-800/80' } : null,
  ].filter(Boolean) as { entry: NotesLeaderboardEntry; place: number; heightClass: string; barClass: string }[];

  return (
    <SectionCard
      title={scope === 'division' && user.divisionCode ? `Division ${user.divisionCode} Notes Score Ranking` : 'College Notes Usage Leaderboard'}
      subtitle="Ranks students on how actively they upload, read, download, and share helpful notes."
      action={
        user.divisionId ? (
          <div className="inline-flex gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setScope('college')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                scope === 'college'
                  ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              All divisions
            </button>
            <button
              type="button"
              onClick={() => setScope('division')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                scope === 'division'
                  ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              My division
            </button>
          </div>
        ) : undefined
      }
    >
      {/* Scoring Rules Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-5 text-xs">
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
          <Upload className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="text-slate-600 dark:text-slate-300">
            Upload <strong className="font-mono text-slate-900 dark:text-white">+{points.upload}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
          <Eye className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="text-slate-600 dark:text-slate-300">
            Daily view <strong className="font-mono text-slate-900 dark:text-white">+{points.view}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
          <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="text-slate-600 dark:text-slate-300">
            Download <strong className="font-mono text-slate-900 dark:text-white">+{points.download}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
          <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="text-slate-600 dark:text-slate-300">
            Helpful bonus <strong className="font-mono text-slate-900 dark:text-white">+{points.helpfulOwnerBonus}</strong>
          </span>
        </div>
      </div>

      {loading ? (
        <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">Loading notes ranking...</div>
      ) : entries.length === 0 ? (
        <EmptyState
          title="No notes activity yet"
          description="Upload, read, or download notes to start earning points and climb the leaderboard."
        />
      ) : (
        <>
          {/* Top 3 Podium */}
          <div className="grid grid-cols-3 gap-2 sm:gap-4 items-end pt-3 pb-2">
            {podiumSlots.map(({ entry, place, heightClass, barClass }) => {
              const isMe = entry.studentId === user.id;
              return (
                <div key={entry.studentId} className="flex flex-col items-center text-center min-w-0">
                  <Avatar name={entry.fullName} size={place === 1 ? 'lg' : 'md'} className="mb-2" />
                  <p className={`text-xs sm:text-sm font-semibold truncate max-w-full ${isMe ? 'text-blue-600 dark:text-blue-400' : 'text-slate-900 dark:text-slate-100'}`}>
                    {entry.fullName}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate max-w-full">
                    {entry.rollNumber} · {entry.uploads} up · {entry.views} read
                  </p>
                  <div className={`w-full mt-2 rounded-t-lg flex flex-col items-center justify-center px-1 ${heightClass} ${barClass} border border-slate-200/60 dark:border-slate-700/60 border-b-0`}>
                    <span className={`font-mono text-lg sm:text-xl font-semibold tabular-nums ${place === 1 ? 'text-white' : 'text-slate-900 dark:text-slate-100'}`}>
                      #{place}
                    </span>
                    <span className={`font-mono text-xs sm:text-sm tabular-nums font-medium ${place === 1 ? 'text-blue-100' : 'text-slate-600 dark:text-slate-300'}`}>
                      {entry.totalScore} pts
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Full Ranking Table */}
          <div className="mt-5 overflow-x-auto border-t border-slate-200 dark:border-slate-800 pt-2">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-medium">Rank</th>
                  <th className="py-2 px-3 font-medium">Student</th>
                  <th className="py-2 px-2 font-medium">Div</th>
                  <th className="py-2 px-2 font-medium text-right">Uploads</th>
                  <th className="py-2 px-2 font-medium text-right">Views</th>
                  <th className="py-2 px-2 font-medium text-right">Downloads</th>
                  <th className="py-2 px-2 font-medium text-right">Bonus</th>
                  <th className="py-2 pl-3 font-medium text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {entries.map((row) => {
                  const isMe = row.studentId === user.id;
                  return (
                    <tr key={row.studentId} className={isMe ? 'bg-blue-50/70 dark:bg-blue-950/30' : ''}>
                      <td className="py-2.5 pr-3 font-mono font-semibold tabular-nums">#{row.rank}</td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={row.fullName} size="sm" />
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 dark:text-white truncate">
                              {row.fullName}{isMe ? ' (You)' : ''}
                            </p>
                            <p className="text-xs font-mono text-slate-500">{row.rollNumber}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-slate-600 dark:text-slate-400">{row.divisionCode}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{row.uploads}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{row.views}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{row.downloads}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        +{row.helpfulBonus}
                      </td>
                      <td className="py-2.5 pl-3 text-right font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                        {row.totalScore}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-3">
            Anti-gaming rule: each note counts at most one view and one download per student per day. Owners earn +{points.helpfulOwnerBonus} bonus points whenever a classmate views their note.
          </p>
        </>
      )}
    </SectionCard>
  );
}
