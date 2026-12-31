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
        'relative h-2 w-full overflow-hidden rounded-sm border border-border bg-muted',
        className,
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        className="h-full bg-primary transition-[width] duration-150"
        style={{ width: `${percent}%` }}
      />
    </ProgressPrimitive.Root>
  );
}
