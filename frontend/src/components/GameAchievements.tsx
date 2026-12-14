import { api } from "../api";
import { useAuth } from "../useAuth";
import { useFetch } from "../useFetch";
import { AchievementList, type Achievement } from "./Progress";

interface Data { players: number; achievements: { id: string; name: string; description: string; xp: number; earned: boolean; earnedBy: number }[] }

/** What a game offers to earn, and how many players have earned each (counted, not estimated). */
export function GameAchievements({ gameKey, gameName }: { gameKey: string; gameName: string }) {
  const { user } = useAuth();
  const { data } = useFetch(() => api<Data>(`/api/games/${gameKey}/achievements`), [gameKey, user?.id ?? 0]);
  if (!data || data.achievements.length === 0) return null;
  const items: Achievement[] = data.achievements.map((a) => ({ ...a, game: gameKey, gameName, earnedAt: null }));
  return (
    <section aria-label="Achievements" className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Achievements</h2>
      <AchievementList items={items} />
      <p className="text-xs text-dim">Earned by {data.achievements.map((a) => `${a.earnedBy} (${a.name})`).join(", ")} of {data.players} {data.players === 1 ? "player" : "players"}. Awarded by the server from verified results only.</p>
    </section>
  );
}
