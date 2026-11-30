import { UserAvatar } from './UserAvatar';

export interface TypingUser {
  userId: string;
  userName: string;
  avatarUrl?: string;
}

interface TypingIndicatorProps {
  users: TypingUser[];
}

export function TypingIndicator({ users }: TypingIndicatorProps) {
  if (users.length === 0) return null;

  return (
    <div className="space-y-2 pt-1.5 pb-1">
      {users.map((u) => (
        <div key={u.userId} className="flex items-end gap-2.5">
          <UserAvatar
            name={u.userName || 'K'}
            avatarUrl={u.avatarUrl}
            sizeClass="h-8 w-8 text-xs"
          />
          <div
            className="flex items-center gap-1.5 rounded-2xl rounded-bl-sm bg-[var(--kave-surface)] px-3.5 py-2.5"
            aria-label={`${u.userName} está digitando`}
          >
            <span
              className="kave-typing-dot h-1.5 w-1.5 rounded-full bg-[#b5bac1]"
              style={{ animationDelay: '0ms' }}
            />
            <span
              className="kave-typing-dot h-1.5 w-1.5 rounded-full bg-[#b5bac1]"
              style={{ animationDelay: '160ms' }}
            />
            <span
              className="kave-typing-dot h-1.5 w-1.5 rounded-full bg-[#b5bac1]"
              style={{ animationDelay: '320ms' }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
