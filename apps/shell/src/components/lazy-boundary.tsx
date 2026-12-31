import { Button } from '@sandook/ui';
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';

export function useRetryableLazy<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>,
): [ComponentType<P>, () => void] {
  const [attempt, setAttempt] = useState(0);
  // Creating a new React.lazy instance bypasses React's cache of a rejected import.
  const Lazy = useMemo(() => {
    void attempt;
    return lazy(loader);
  }, [loader, attempt]);
  const retry = useCallback(() => {
    setAttempt((count) => count + 1);
  }, []);
  return [Lazy, retry];
}

interface LazyErrorBoundaryProps {
  message: string;
  variant?: 'overlay' | 'inline' | undefined;
  resetKey?: string | number | undefined;
  onRetry: () => void;
  onDismiss?: (() => void) | undefined;
  onError?: (() => void) | undefined;
  children: ReactNode;
}

interface LazyErrorBoundaryState {
  failed: boolean;
}

export class LazyErrorBoundary extends Component<LazyErrorBoundaryProps, LazyErrorBoundaryState> {
  override state: LazyErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): LazyErrorBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(): void {
    this.props.onError?.();
  }

  override componentDidUpdate(prevProps: LazyErrorBoundaryProps): void {
    if (this.state.failed && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  private handleRetry = (): void => {
    this.setState({ failed: false });
    this.props.onRetry();
  };

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const { message, variant = 'overlay', onDismiss } = this.props;
    return (
      <LazyErrorFallback
        message={message}
        variant={variant}
        onRetry={this.handleRetry}
        onDismiss={onDismiss}
      />
    );
  }
}

function LazyErrorFallback({
  message,
  variant,
  onRetry,
  onDismiss,
}: {
  message: string;
  variant: 'overlay' | 'inline';
  onRetry: () => void;
  onDismiss?: (() => void) | undefined;
}) {
  useEffect(() => {
    if (variant !== 'overlay' || !onDismiss) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [variant, onDismiss]);

  const card = (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-lg border border-destructive/35 bg-card p-5 text-sm text-foreground shadow-[var(--sandook-shadow-md)]"
      onClick={variant === 'overlay' ? (event) => event.stopPropagation() : undefined}
    >
      <p>{message}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={onRetry}>
          Try again
        </Button>
        {onDismiss ? (
          <Button size="sm" variant="outline" onClick={onDismiss}>
            Dismiss
          </Button>
        ) : null}
      </div>
    </div>
  );

  if (variant === 'inline') {
    return <div className="mx-auto w-full max-w-3xl">{card}</div>;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-overlay px-4 pt-[14vh]"
      onClick={onDismiss}
    >
      <div className="w-full max-w-md">{card}</div>
    </div>
  );
}

export function LazySlot({
  message,
  variant = 'overlay',
  resetKey,
  fallback,
  onRetry,
  onDismiss,
  onError,
  children,
}: LazyErrorBoundaryProps & { fallback: ReactNode }) {
  return (
    <LazyErrorBoundary
      message={message}
      variant={variant}
      resetKey={resetKey}
      onRetry={onRetry}
      onDismiss={onDismiss}
      onError={onError}
    >
      <Suspense fallback={fallback}>{children}</Suspense>
    </LazyErrorBoundary>
  );
}
