import type { NetworkOptions } from '@sandook/core';
import { Input, Label, Textarea } from '@sandook/ui';
import { useId } from 'react';

export interface NetworkText {
  relays: string;
  stun: string;
  turn: string;
  username: string;
  password: string;
}

export const NO_NETWORK: NetworkText = {
  relays: '',
  stun: '',
  turn: '',
  username: '',
  password: '',
};

const words = (text: string) => text.split(/[\s,]+/).filter(Boolean);
export const relaysOf = (text: NetworkText) => words(text.relays);

/** Core checks the addresses. What is left empty keeps its default. */
export function networkOf(text: NetworkText): NetworkOptions {
  const relays = relaysOf(text);
  const iceServers = [
    ...words(text.stun).map((urls) => ({ urls })),
    ...words(text.turn).map((urls) => ({
      urls,
      username: text.username,
      credential: text.password,
    })),
  ];
  return {
    ...(relays.length > 0 && { relays }),
    ...(iceServers.length > 0 && { iceServers }),
  };
}

export function NetworkFields({
  value,
  onChange,
}: {
  value: NetworkText;
  onChange: (next: NetworkText) => void;
}) {
  const id = useId();
  const set = (patch: Partial<NetworkText>) => onChange({ ...value, ...patch });
  return (
    <details className="max-w-xl text-sm" open={value.relays !== '' || undefined}>
      <summary className="cursor-pointer font-medium text-foreground">Use your own servers</summary>
      <div className="flex flex-col gap-3.5 pt-3">
        <p className="text-muted-foreground">
          Both devices need to use the same relays. The QR code already includes them, but if you
          type the code, you need to enter the relays on the other device too. To change them later,
          you will have to link the devices again.
        </p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-relays`}>Relays, one per line</Label>
          <Textarea
            id={`${id}-relays`}
            rows={2}
            placeholder="wss://relay.example.com"
            value={value.relays}
            onChange={(event) => set({ relays: event.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-stun`}>STUN server</Label>
          <Input
            id={`${id}-stun`}
            placeholder="stun:stun.example.com:3478"
            value={value.stun}
            onChange={(event) => set({ stun: event.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-turn`}>TURN server</Label>
          <Input
            id={`${id}-turn`}
            placeholder="turn:turn.example.com:3478"
            value={value.turn}
            onChange={(event) => set({ turn: event.target.value })}
          />
        </div>
        {value.turn ? (
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-user`}>TURN user name</Label>
              <Input
                id={`${id}-user`}
                autoComplete="off"
                value={value.username}
                onChange={(event) => set({ username: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-password`}>TURN password</Label>
              <Input
                id={`${id}-password`}
                type="password"
                autoComplete="off"
                value={value.password}
                onChange={(event) => set({ password: event.target.value })}
              />
            </div>
          </div>
        ) : null}
      </div>
    </details>
  );
}
