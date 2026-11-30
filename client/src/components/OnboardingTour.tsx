import { useCallback, useEffect, useRef, useState } from 'react';

interface TourStep {
  target: string;
  title: string;
  description: string;
  placement: 'right' | 'top-right';
  radius: number;
}

const TOUR_STEPS: TourStep[] = [
  {
    target: 'create-server',
    title: 'Crie ou entre em servidores',
    description:
      'Clique aqui para criar seu próprio servidor de voz ou entrar em um usando um convite.',
    placement: 'right',
    radius: 12,
  },
  {
    target: 'add-friend',
    title: 'Adicione seus amigos',
    description:
      'Convide amigos por aqui para trocar mensagens e fazer chamadas privadas.',
    placement: 'right',
    radius: 8,
  },
  {
    target: 'user-settings',
    title: 'Configure seu áudio e perfil',
    description:
      'Ajuste microfone, fone de ouvido, isolamento de voz e preferências do app aqui.',
    placement: 'top-right',
    radius: 8,
  },
];

interface OnboardingTourProps {
  isOpen: boolean;
  fpsMode?: boolean;
  onComplete: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const POPOVER_WIDTH = 296;
const POPOVER_ESTIMATED_HEIGHT = 156;
const SPOTLIGHT_PAD = 4;

export function OnboardingTour({ isOpen, fpsMode = false, onComplete }: OnboardingTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);

  const currentStep = TOUR_STEPS[stepIndex];
  const isLastStep = stepIndex === TOUR_STEPS.length - 1;

  const measureTarget = useCallback(() => {
    if (!isOpen || !currentStep) return false;
    const el = document.querySelector(`[data-tour="${currentStep.target}"]`);
    if (!el) return false;

    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;

    setRect({
      top: r.top - SPOTLIGHT_PAD,
      left: r.left - SPOTLIGHT_PAD,
      width: r.width + SPOTLIGHT_PAD * 2,
      height: r.height + SPOTLIGHT_PAD * 2,
    });
    return true;
  }, [isOpen, currentStep]);

  // Reset to step 0 when opened
  useEffect(() => {
    if (isOpen) {
      setStepIndex(0);
      setRect(null);
    }
  }, [isOpen]);

  // Wait for DOM mount of target element & track window resize/scroll
  useEffect(() => {
    if (!isOpen) return;

    let rafId: number | null = null;
    let pollTimer: number | null = null;

    const tryMeasure = () => {
      if (!measureTarget()) {
        pollTimer = window.setTimeout(() => {
          rafId = requestAnimationFrame(tryMeasure);
        }, 60);
      }
    };

    tryMeasure();

    const handleReposition = () => {
      measureTarget();
    };

    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, stepIndex, measureTarget]);

  // Auto-focus primary action button on step change for quick keyboard navigation
  useEffect(() => {
    if (!isOpen || !rect) return;
    const timer = window.setTimeout(() => {
      nextBtnRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [isOpen, stepIndex, rect]);

  const handleNext = useCallback(() => {
    if (isLastStep) {
      onComplete();
    } else {
      setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1));
    }
  }, [isLastStep, onComplete]);

  // Keyboard navigation: Esc to skip, Enter to advance
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onComplete();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onComplete]);

  if (!isOpen || !rect || !currentStep) return null;

  // Calculate popover coordinates safely inside viewport
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const gap = 14;

  let popLeft = rect.left + rect.width + gap;
  let popTop = rect.top + rect.height / 2 - POPOVER_ESTIMATED_HEIGHT / 2;

  if (currentStep.placement === 'top-right') {
    popLeft = rect.left + rect.width + gap;
    popTop = rect.top + rect.height - POPOVER_ESTIMATED_HEIGHT;
  }

  // Clamp inside viewport margins
  popLeft = Math.max(12, Math.min(popLeft, vw - POPOVER_WIDTH - 12));
  popTop = Math.max(12, Math.min(popTop, vh - POPOVER_ESTIMATED_HEIGHT - 12));

  const transitionStyle = fpsMode
    ? 'none'
    : 'top 220ms ease-out, left 220ms ease-out, width 220ms ease-out, height 220ms ease-out, border-radius 220ms ease-out';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Tutorial: ${currentStep.title}`}
      className="fixed inset-0 z-[90] select-none"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Click-blocking transparent layer */}
      <div className="fixed inset-0" />

      {/* Spotlight Cutout Overlay */}
      <div
        className="pointer-events-none fixed"
        style={{
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
          borderRadius: currentStep.radius,
          border: '1.5px solid rgba(255, 255, 255, 0.25)',
          boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.72)',
          transition: transitionStyle,
        }}
      />

      {/* Compact Coachmark Popover */}
      <div
        className="fixed w-[296px] rounded-[10px] border border-white/[0.08] bg-[#272930] p-4 shadow-2xl"
        style={{
          top: popTop,
          left: popLeft,
          transition: transitionStyle,
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <h4 className="font-display text-sm font-bold text-white leading-snug">
            {currentStep.title}
          </h4>
          <span className="shrink-0 text-[11px] font-medium text-[#949ba4]">
            {stepIndex + 1}/{TOUR_STEPS.length}
          </span>
        </div>

        <p className="mt-1.5 text-xs leading-relaxed text-[#B5BAC1]">
          {currentStep.description}
        </p>

        <div className="mt-4 flex items-center justify-between">
          <button
            type="button"
            onClick={onComplete}
            className="text-xs font-medium text-[#949ba4] hover:text-white transition-colors cursor-pointer"
          >
            Pular
          </button>

          <button
            ref={nextBtnRef}
            type="button"
            onClick={handleNext}
            className="rounded-md bg-[var(--kave-primary)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--kave-primary-hover)] focus:outline-none focus:ring-2 focus:ring-white/30 transition-colors cursor-pointer"
          >
            {isLastStep ? 'Concluir' : 'Entendi'}
          </button>
        </div>
      </div>
    </div>
  );
}
