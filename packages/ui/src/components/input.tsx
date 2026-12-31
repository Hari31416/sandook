import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export function Input({ className, type = 'text', ...props }: ComponentProps<'input'>) {
  return (
    <input
      type={type}
      className={cn(
        'flex h-10 w-full rounded-md border border-border-strong bg-card px-3.5 py-1.5 text-sm text-foreground shadow-[var(--sandook-shadow-xs)] placeholder:text-muted-foreground/80 transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive file:mr-3 file:-ml-1.5 file:h-7 file:rounded-sm file:border-0 file:bg-primary-soft file:px-3 file:text-xs file:font-semibold file:text-primary hover:file:bg-primary-soft/80 file:cursor-pointer [@media(pointer:coarse)]:min-h-11',
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      className={cn(
        'flex min-h-20 w-full rounded-md border border-border-strong bg-card px-3.5 py-2.5 text-sm text-foreground shadow-[var(--sandook-shadow-xs)] placeholder:text-muted-foreground/80 transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive',
        className,
      )}
      {...props}
    />
  );
}
