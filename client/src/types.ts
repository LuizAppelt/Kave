export type InputProfile = 'voice-isolation' | 'normal';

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
}

export interface StreamSettings {
  resolution: '720p' | '1080p';
  fps: 30 | 60;
}
