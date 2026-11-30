export type InputProfile = 'voice-isolation' | 'normal';

export type ThemeId = 'cyber-nocturne' | 'obsidian' | 'ember' | 'echo' | 'custom';

export interface CustomThemeColors {
  primary: string;
  secondary: string;
  tertiary: string;
}

export const DEFAULT_CUSTOM_THEME: CustomThemeColors = {
  primary: '#6366F1',
  secondary: '#10B981',
  tertiary: '#F59E0B',
};

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  tagline: string;
  swatches: [string, string, string];
}

export const KAVE_THEMES: ThemeMeta[] = [
  {
    id: 'cyber-nocturne',
    name: 'Graphite Indigo',
    tagline: 'Grafite + Índigo Suave',
    swatches: ['#1F2025', '#6366F1', '#10B981'],
  },
  {
    id: 'obsidian',
    name: 'Obsidian Amber',
    tagline: 'Grafite + Âmbar',
    swatches: ['#1C1E22', '#F59E0B', '#10B981'],
  },
  {
    id: 'ember',
    name: 'Ember',
    tagline: 'Grafite Quente + Laranja',
    swatches: ['#211E1C', '#EA580C', '#10B981'],
  },
  {
    id: 'echo',
    name: 'Emerald',
    tagline: 'Grafite + Esmeralda',
    swatches: ['#1D2125', '#10B981', '#6366F1'],
  },
];

export interface Participant {
  id: string;
  name: string;
  avatarUrl?: string;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  sharing: null | 'screen' | 'video';
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  avatarUrl?: string;
  imageUrl?: string;
  text: string;
  timestamp: number;
}

export interface RecentRoom {
  id: string;
  label: string;
  lastJoined: number;
  pinned?: boolean;
}

export interface StreamSettings {
  resolution: '720p' | '1080p';
  fps: 30 | 60;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
}

export interface PublicUser {
  id: string;
  name: string;
  avatarUrl?: string;
  online: boolean;
  lastSeen?: number;
}

export interface FriendRequest {
  id: string;
  from: PublicUser;
  timestamp: number;
}

export interface DirectMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  imageUrl?: string;
  text: string;
  timestamp: number;
}

export interface Conversation {
  id: string;
  type: 'dm' | 'group';
  name: string;
  members: PublicUser[];
  messages: DirectMessage[];
  unread: number;
  lastMessageAt: number;
}

export interface FixedServer {
  id: string;
  inviteCode: string;
  name: string;
  hasPassword: boolean;
  ownerId: string;
  voiceRoomId: string;
  voiceChannelName: string;
  textChannelName: string;
  createdAt: number;
  voiceCount?: number;
  members?: PublicUser[];
}
