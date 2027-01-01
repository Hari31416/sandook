import { useId, type ReactNode } from 'react';
import { Button } from '../components/button';
import { Label } from '../components/label';

/** One tool's options and its button. `need` says what to choose first, and keeps the button off. */
export function ToolForm({
  action,
  need,
  busy,
  onRun,
  children,
}: {
  action: string;
  need: string | undefined;
  busy: boolean;
  onRun: () => void;
  children?: ReactNode;
}) {
  return (
    <form
      className="flex flex-col items-start gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!need && !busy) onRun();
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" disabled={Boolean(need) || busy}>
          {busy ? 'Working...' : action}
        </Button>
        {need ? <p className="text-muted-foreground">{need}</p> : null}
      </div>
    </form>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (props: { id: string; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children({ id, ...(hint && { 'aria-describedby': `${id}-hint` }) })}
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** One choice out of a few. */
export function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium leading-none text-foreground">{label}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {options.map((option) => (
          <label key={option.value} className="flex cursor-pointer items-center gap-2">
            <input
              type="radio"
              name={name}
              className="h-4 w-4 accent-primary"
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
