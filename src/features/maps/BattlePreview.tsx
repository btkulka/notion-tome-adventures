import React, { useEffect, useRef } from 'react';
import type { GeneratedBattlemap } from './gen/battlemap';
import { paintBattle } from './paintBattle';

/** A generated battle map as a top-down chart (paintBattle.ts), for the generator's dialog. */
export function BattlePreview({ battle, className }: { battle: GeneratedBattlemap; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (ref.current) paintBattle(ref.current, battle.terrain, battle.props, battle.zones);
  }, [battle]);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
