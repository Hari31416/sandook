import * as ProgressPrimitive from '@radix-ui/react-progress';
import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export function Progress({
  className,
  value,
  max = 100,
  ...props
}: ComponentProps<typeof ProgressPrimitive.Root>) {
  const safeMax = max > 0 ? max : 100;
  const clamped = value == null ? 0 : Math.max(0, Math.min(safeMax, value));
  const percent = (clamped / safeMax) * 100;

  return (
    <ProgressPrimitive.Root
      max={safeMax}
      value={value ?? null}
      className={cn(
        'relative h-2.5 w-full overflow-hidden rounded-full border border-border bg-muted',
        className,
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        className="h-full rounded-full bg-[linear-gradient(90deg,var(--sandook-accent),var(--sandook-accent-warm))] transition-[width] duration-200"
        style={{ width: `${percent}%` }}
      />
    </ProgressPrimitive.Root>
  );
}
