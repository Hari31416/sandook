import {
  cloneElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/cn';

export interface TooltipProps {
  content: ReactNode;
  enabled?: boolean;
  side?: 'right' | 'top' | 'bottom' | 'left';
  offset?: number;
  className?: string;
  children: ReactElement<{
    onMouseEnter?: (event: MouseEvent<HTMLElement>) => void;
    onMouseLeave?: (event: MouseEvent<HTMLElement>) => void;
    onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
    onFocus?: (event: FocusEvent<HTMLElement>) => void;
    onBlur?: (event: FocusEvent<HTMLElement>) => void;
    onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  }>;
}

interface Position {
  top: number;
  left: number;
}

const VIEWPORT_MARGIN = 8;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isFocusVisible(element: HTMLElement): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}

export function Tooltip({
  content,
  enabled = true,
  side = 'right',
  offset = 8,
  className,
  children,
}: TooltipProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<Position>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  const hide = useCallback(() => {
    setOpen(false);
  }, []);

  const show = useCallback((element: HTMLElement) => {
    triggerRef.current = element;
    setOpen(true);
  }, []);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    const tip = tooltipRef.current;
    if (!trigger || !tip) return;

    const triggerRect = trigger.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();

    let top: number;
    let left: number;

    if (side === 'right') {
      left = triggerRect.right + offset;
      top = triggerRect.top + (triggerRect.height - tipRect.height) / 2;
    } else if (side === 'left') {
      left = triggerRect.left - tipRect.width - offset;
      top = triggerRect.top + (triggerRect.height - tipRect.height) / 2;
    } else if (side === 'top') {
      left = triggerRect.left + (triggerRect.width - tipRect.width) / 2;
      top = triggerRect.top - tipRect.height - offset;
    } else {
      left = triggerRect.left + (triggerRect.width - tipRect.width) / 2;
      top = triggerRect.bottom + offset;
    }

    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - tipRect.width - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - tipRect.height - VIEWPORT_MARGIN);

    setPosition({
      left: clamp(left, VIEWPORT_MARGIN, maxLeft),
      top: clamp(top, VIEWPORT_MARGIN, maxTop),
    });
  }, [offset, side]);

  useEffect(() => {
    if (!enabled) setOpen(false);
  }, [enabled]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, content, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => hide();
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', hide);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', hide);
    };
  }, [open, hide]);

  if (!enabled) return children;

  const childProps = children.props;

  const trigger = cloneElement(children, {
    onMouseEnter: (event: MouseEvent<HTMLElement>) => {
      childProps.onMouseEnter?.(event);
      show(event.currentTarget);
    },
    onMouseLeave: (event: MouseEvent<HTMLElement>) => {
      childProps.onMouseLeave?.(event);
      hide();
    },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      childProps.onPointerDown?.(event);
      hide();
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      childProps.onFocus?.(event);
      if (isFocusVisible(event.currentTarget)) show(event.currentTarget);
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      childProps.onBlur?.(event);
      hide();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      childProps.onKeyDown?.(event);
      if (event.key === 'Escape') hide();
    },
  });

  return (
    <>
      {trigger}
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={tooltipRef}
              role="tooltip"
              style={{ top: position.top, left: position.left }}
              className={cn(
                'pointer-events-none fixed z-50 whitespace-nowrap rounded-sm bg-foreground px-2.5 py-1 text-xs font-semibold text-background shadow-[var(--sandook-shadow-md)]',
                className,
              )}
            >
              {content}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
