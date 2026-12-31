import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium leading-none transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [@media(pointer:coarse)]:min-h-11',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary-hover',
        secondary: 'bg-secondary text-foreground border border-border hover:border-border-strong',
        outline:
          'bg-card text-foreground border border-border-strong hover:border-foreground/50 hover:bg-secondary/60',
        ghost: 'text-foreground hover:bg-secondary',
        quiet: 'text-muted-foreground hover:text-foreground hover:bg-secondary',
        'quiet-destructive':
          'text-muted-foreground hover:text-destructive hover:bg-destructive-soft focus-visible:text-destructive focus-visible:bg-destructive-soft',
        destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive-hover',
        'destructive-outline':
          'bg-card text-destructive border border-destructive/50 hover:bg-destructive-soft hover:border-destructive',
        link: 'text-primary underline-offset-4 hover:underline p-0 h-auto min-h-0 [@media(pointer:coarse)]:min-h-0',
      },
      size: {
        default: 'h-9 px-3.5',
        sm: 'h-9 px-3',
        lg: 'h-10 px-5',
        icon: 'h-9 w-9 p-0 [@media(pointer:coarse)]:min-w-11',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export type ButtonProps = ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  };

export function Button({
  className,
  variant,
  size,
  asChild = false,
  type = 'button',
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      type={asChild ? undefined : type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { buttonVariants };
