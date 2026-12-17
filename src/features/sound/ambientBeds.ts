/**
 * A small local bus of looping ambient beds (the map's land sounds, render/ambience.ts).
 * Its own AudioContext, apart from the jukebox's engine: nothing here is synced to the
 * table, and the jukebox's mix is never touched. Each bed is one decoded loop through
 * its own gain; `set` eases the gains (Web Audio's setTargetAtTime), so it can be called
 * every frame. A bed whose file is missing or won't decode stays silent.
 *
 * Browsers hold sound back until the page is touched: the context starts suspended and
 * resumes on the first click or key. While the bus is silent the context is suspended.
 */

/**
 * Gains are handed to Web Audio this often (seconds), each easing toward its level with
 * this time constant: the mix's levels are already eased (0.8 s), this only smooths the
 * steps between hand-overs without piling up automation events every frame.
 */
const EVERY = 0.25;
const SMOOTH = 0.15;
/** Below this the bus counts as silent and the context sleeps. */
const SILENT = 0.0005;

export class AmbientBeds {
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private beds = new Map<string, GainNode>();
  private disposed = false;
  private loading = false;
  private busLevel = 0;
  private applied = -Infinity;

  constructor(private readonly files: Record<string, string>) {
    for (const type of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(type, this.onGesture, { capture: true });
  }

  private onGesture = () => {
    if (this.busLevel > SILENT) this.wake();
  };

  private ensure(): AudioContext | null {
    if (this.disposed || typeof AudioContext === 'undefined') return null;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.bus = this.ctx.createGain();
      this.bus.gain.value = 0;
      this.bus.connect(this.ctx.destination);
    }
    if (!this.loading) {
      this.loading = true;
      for (const [id, url] of Object.entries(this.files)) void this.load(id, url);
    }
    return this.ctx;
  }

  private async load(id: string, url: string) {
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const data = await res.arrayBuffer();
      const ctx = this.ctx;
      if (!ctx || this.disposed) return;
      const buffer = await ctx.decodeAudioData(data);
      if (this.disposed) return;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.bus!);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.connect(gain);
      // Each bed starts at its own spot in the loop, so they don't all swell together.
      src.start(0, Math.random() * buffer.duration);
      this.beds.set(id, gain);
    } catch {
      // Missing or undecodable: this bed stays silent.
    }
  }

  private wake() {
    const ctx = this.ensure();
    if (ctx?.state === 'suspended' && (navigator.userActivation?.hasBeenActive ?? true)) ctx.resume().catch(() => undefined);
  }

  /** The bus gain and each bed's level (0 … 1, the mix's levels). Cheap; call each frame. */
  set(busGain: number, levels: Readonly<Record<string, number>>) {
    if (this.disposed) return;
    this.busLevel = busGain;
    if (busGain <= SILENT) {
      if (this.ctx?.state === 'running' && this.bus) {
        this.bus.gain.cancelScheduledValues(this.ctx.currentTime);
        this.bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
        this.applied = -Infinity;
        // Sleep once it has faded.
        if (this.bus.gain.value <= SILENT) this.ctx.suspend().catch(() => undefined);
      }
      return;
    }
    this.wake();
    const ctx = this.ctx;
    if (!ctx || !this.bus) return;
    const t = ctx.currentTime;
    if (t - this.applied < EVERY) return;
    this.applied = t;
    this.bus.gain.cancelScheduledValues(t);
    this.bus.gain.setTargetAtTime(busGain, t, 0.3);
    for (const [id, gain] of this.beds) {
      gain.gain.cancelScheduledValues(t);
      gain.gain.setTargetAtTime(levels[id] ?? 0, t, SMOOTH);
    }
  }

  dispose() {
    this.disposed = true;
    for (const type of ['pointerdown', 'keydown', 'touchend'] as const) window.removeEventListener(type, this.onGesture, { capture: true });
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.beds.clear();
  }
}
