import { Navigate, Route, Routes } from "react-router-dom";
import { Shell } from "./components/Shell";
import { Arcade } from "./pages/Arcade";
import { Friends } from "./pages/Friends";
import { League } from "./pages/League";
import { Play } from "./pages/Play";
import { Profile } from "./pages/Profile";
import { Today } from "./pages/Today";
import { AuthProvider } from "./useAuth";
import { GamesProvider } from "./useGames";

export function App() {
  return (
    <AuthProvider>
      <GamesProvider>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<Today />} />
            <Route path="arcade" element={<Arcade />} />
            <Route path="league" element={<League />} />
            <Route path="friends" element={<Friends />} />
            <Route path="profile" element={<Profile />} />
            <Route path="play/:key" element={<Play />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </GamesProvider>
    </AuthProvider>
  );
}
