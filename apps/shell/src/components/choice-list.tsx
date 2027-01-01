import { cn } from '@sandook/ui';
import { useId } from 'react';

export interface Choice<T extends string> {
  value: T;
  label: string;
  hint: string;
  destructive?: boolean;
}

/** Radio buttons with an explanation each. */
export function ChoiceList<T extends string>({
  legend,
  value,
  choices,
  onChange,
}: {
  legend: string;
  value: T;
  choices: Choice<T>[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="pb-1 text-sm font-medium text-foreground">{legend}</legend>
      {choices.map((choice) => (
        <label
          key={choice.value}
          className={cn(
            'flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-sm',
            choice.value !== value
              ? 'border-border bg-card hover:border-border-strong'
              : choice.destructive
                ? 'border-destructive bg-destructive-soft'
                : 'border-primary bg-primary-soft',
          )}
        >
          <input
            type="radio"
            name={name}
            value={choice.value}
            checked={choice.value === value}
            onChange={() => onChange(choice.value)}
            className={cn(
              'mt-1',
              choice.destructive
                ? 'accent-[var(--sandook-danger)]'
                : 'accent-[var(--sandook-accent)]',
            )}
          />
          <span>
            <span className="block font-medium text-foreground">{choice.label}</span>
            <span className="block text-xs text-muted-foreground">{choice.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
