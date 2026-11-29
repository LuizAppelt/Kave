import { useEffect, useState } from 'react';
import { HomeView } from './components/HomeView';
import { RoomView } from './components/RoomView';
import { applyThemeToDocument } from './lib/theme';
import {
  DEFAULT_CUSTOM_THEME,
  type CustomThemeColors,
  type InputProfile,
  type RecentRoom,
  type ThemeId,
} from './types';

const VALID_THEMES: ThemeId[] = ['cyber-nocturne', 'obsidian', 'ember', 'echo', 'custom'];

const DEFAULT_RECENT_ROOMS: RecentRoom[] = [
  { id: 'SQUAD1', label: 'Squad', lastJoined: Date.now() - 3600_000 },
  { id: 'FILME1', label: 'Noite de Filme', lastJoined: Date.now() - 7200_000 },
];

export default function App() {
  const [userName, setUserName] = useState<string>(
    () => localStorage.getItem('kave_name') || 'Convidado'
  );
  const [inputProfile, setInputProfile] = useState<InputProfile>(
    () => (localStorage.getItem('kave_profile') as InputProfile) || 'voice-isolation'
  );
  const [selectedMicId, setSelectedMicId] = useState<string>(
    () => localStorage.getItem('kave_mic') || ''
  );
  const [selectedOutputId, setSelectedOutputId] = useState<string>(
    () => localStorage.getItem('kave_output') || ''
  );
  const [fpsMode, setFpsMode] = useState<boolean>(
    () => localStorage.getItem('kave_fps') === '1'
  );
  const [sfxEnabled, setSfxEnabled] = useState<boolean>(
    () => localStorage.getItem('kave_sfx') !== '0'
  );
  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = localStorage.getItem('kave_theme') as ThemeId | null;
    return saved && VALID_THEMES.includes(saved) ? saved : 'cyber-nocturne';
  });
  const [customTheme, setCustomTheme] = useState<CustomThemeColors>(() => {
    try {
      const saved = localStorage.getItem('kave_custom_theme');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.primary && parsed?.secondary && parsed?.tertiary) {
          return parsed;
        }
      }
    } catch {
      // ignore invalid JSON
    }
    return DEFAULT_CUSTOM_THEME;
  });
  const [recentRooms, setRecentRooms] = useState<RecentRoom[]>(() => {
    try {
      const saved = localStorage.getItem('kave_rooms');
      return saved ? JSON.parse(saved) : DEFAULT_RECENT_ROOMS;
    } catch {
      return DEFAULT_RECENT_ROOMS;
    }
  });

  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem('kave_name', userName);
  }, [userName]);

  useEffect(() => {
    localStorage.setItem('kave_profile', inputProfile);
  }, [inputProfile]);

  useEffect(() => {
    localStorage.setItem('kave_mic', selectedMicId);
  }, [selectedMicId]);

  useEffect(() => {
    localStorage.setItem('kave_output', selectedOutputId);
  }, [selectedOutputId]);

  useEffect(() => {
    localStorage.setItem('kave_fps', fpsMode ? '1' : '0');
    document.documentElement.classList.toggle('fps-mode', fpsMode);
  }, [fpsMode]);

  useEffect(() => {
    localStorage.setItem('kave_sfx', sfxEnabled ? '1' : '0');
  }, [sfxEnabled]);

  useEffect(() => {
    localStorage.setItem('kave_theme', theme);
    localStorage.setItem('kave_custom_theme', JSON.stringify(customTheme));
    applyThemeToDocument(theme, customTheme);
  }, [theme, customTheme]);

  useEffect(() => {
    localStorage.setItem('kave_rooms', JSON.stringify(recentRooms));
  }, [recentRooms]);

  const handleJoinRoom = (roomId: string, label?: string) => {
    const cleanId = roomId.trim().toUpperCase();
    if (!cleanId) return;

    setRecentRooms((prev) => {
      const existing = prev.find((r) => r.id === cleanId);
      const updated: RecentRoom = {
        id: cleanId,
        label: label || existing?.label || `Sala #${cleanId}`,
        lastJoined: Date.now(),
      };
      return [updated, ...prev.filter((r) => r.id !== cleanId)].slice(0, 8);
    });

    setActiveRoomId(cleanId);
  };

  const handleRemoveRecentRoom = (id: string) => {
    setRecentRooms((prev) => prev.filter((r) => r.id !== id));
  };

  if (activeRoomId) {
    return (
      <RoomView
        roomId={activeRoomId}
        userName={userName || 'Convidado'}
        inputProfile={inputProfile}
        onChangeInputProfile={setInputProfile}
        selectedMicId={selectedMicId}
        selectedOutputId={selectedOutputId}
        fpsMode={fpsMode}
        onToggleFpsMode={() => setFpsMode((v) => !v)}
        sfxEnabled={sfxEnabled}
        onLeave={() => setActiveRoomId(null)}
      />
    );
  }

  return (
    <HomeView
      userName={userName}
      onChangeUserName={setUserName}
      inputProfile={inputProfile}
      onChangeInputProfile={setInputProfile}
      selectedMicId={selectedMicId}
      onChangeMicId={setSelectedMicId}
      selectedOutputId={selectedOutputId}
      onChangeOutputId={setSelectedOutputId}
      fpsMode={fpsMode}
      onToggleFpsMode={() => setFpsMode((v) => !v)}
      sfxEnabled={sfxEnabled}
      onToggleSfx={() => setSfxEnabled((v) => !v)}
      theme={theme}
      onChangeTheme={setTheme}
      customTheme={customTheme}
      onChangeCustomTheme={setCustomTheme}
      recentRooms={recentRooms}
      onRemoveRecentRoom={handleRemoveRecentRoom}
      onJoinRoom={handleJoinRoom}
    />
  );
}
