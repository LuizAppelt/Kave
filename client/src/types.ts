export type InputProfile = 'voice-isolation' | 'normal';

export type ThemeId = 'cyber-nocturne' | 'obsidian' | 'ember' | 'echo' | 'custom';

export interface CustomThemeColors {
  primary: string;
  secondary: string;
  tertiary: string;
}

export const DEFAULT_CUSTOM_THEME: CustomThemeColors = {
  primary: '#FF0055',
  secondary: '#00E5FF',
  tertiary: '#9D4EDD',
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
    name: 'Cyber Nocturne',
    tagline: 'AMOLED + #FF0055 + Ciano',
    swatches: ['#000000', '#FF0055', '#00E5FF'],
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    tagline: 'AMOLED + Âmbar + Índigo',
    swatches: ['#000000', '#F59E0B', '#6366F1'],
  },
  {
    id: 'ember',
    name: 'Ember Cinema',
    tagline: 'Obsidiana Quente + Brasa',
    swatches: ['#080706', '#FF6B35', '#EAB308'],
  },
  {
    id: 'echo',
    name: 'Echo Studio',
    tagline: 'OLED + Lima Ácido + Ciano',
    swatches: ['#000000', '#A3E635', '#22D3EE'],
  },
];

export interface Participant {
  id: string;
  name: string;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  sharing: null | 'screen' | 'video';
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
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
