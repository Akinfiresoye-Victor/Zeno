import { mascotBus } from '../../mascot/bus';
import { MascotState } from '../../mascot/types';

export type MiniMascotEventKind =
  | 'summon'
  | 'typing'
  | 'queued'
  | 'running'
  | 'streaming'
  | 'approval'
  | 'done'
  | 'done_long'
  | 'failed'
  | 'cancelled'
  | 'panic'
  | 'paused'
  | 'idle_sleep'
  | 'praise';

export interface MiniBubbleContext {
  step?: string;
  slash?: string;
  app?: string;
}

const EVENT_LINES: Record<MiniMascotEventKind, readonly string[]> = {
  summon: [
    'Hey! Ready for a quick errand.',
    'What are we tackling?',
    'At your service, sharp and fast.',
    'Summoned! Drop a task or /slash.',
    'ThistleMini reporting for duty.',
    'One quick prompt away.',
    'Let us knock something off your list.',
    'Eyes open, tools packed.',
  ],
  typing: [
    'Listening closely...',
    'Ooh, what is it?',
    'Type away, I am ready.',
    'Tracking every keystroke.',
    'Formatting my focus.',
    'Standing by...',
    'Ready when you press Enter.',
    'Got my tiny notebook out.',
  ],
  queued: [
    'Queued up! Starting in a moment.',
    'In the pipeline!',
    'Lining up the right tools.',
    'On deck and ready.',
    'Warming up the engine.',
    'Next in line!',
    'Packing only the tools we need.',
    'Hold tight, kicking off soon.',
  ],
  running: [
    'Working on it...',
    'Crunching through the steps.',
    'On the case!',
    'Checking the details carefully.',
    'Running cleanly in the background.',
    'Making progress!',
    'Keep working, I have got this.',
    'Stepping through it now.',
  ],
  streaming: [
    'Drafting the answer now...',
    'Putting the pieces together.',
    'Almost ready to share!',
    'Writing it up cleanly.',
    'Shaping the final response.',
    'Just polishing the output.',
    'Coming right up!',
    'Summarizing what I found.',
  ],
  approval: [
    'Hey! Need your okay before I proceed.',
    'Quick safety check — allow this?',
    'Orchid wants your green light.',
    'Waiting on your approval!',
    'Should I go ahead with this?',
    'Paused for your confirmation.',
    'Tap Allow or Deny when ready.',
    'Safety first! Check this action.',
  ],
  done: [
    'All done!',
    'Nailed it. Ready when you are.',
    'Finished cleanly!',
    'Errand complete!',
    'Wrapped that up for you.',
    'Check out the result!',
    'Smooth sailing — all done.',
    'Mission accomplished!',
  ],
  done_long: [
    'Big one finished! Victory dance!',
    'Boom! That routine/errand is done!',
    'High five! Everything completed.',
    'Dancing through the finish line!',
    'Heavy lifting complete!',
    'Wrapped up a tricky one!',
    'All steps verified and done!',
    'Ta-da! Ready for the next one.',
  ],
  failed: [
    'Ouch, hit a snag on that one.',
    'Something went sideways — check the error.',
    'Oof! That did not go as planned.',
    'Ran into a bump. Want to retry?',
    'Yikes, failed! Details are in the card.',
    'Tripped over an error.',
    'That hurt a little — check logs or retry.',
    'Blocked or errored out!',
  ],
  cancelled: [
    'Cancelled! Stopping right away.',
    'Okay, dropping that errand.',
    'Aborted cleanly.',
    'Stopped on your command.',
    'Never mind that one.',
    'Halted! Ready for something else.',
    'Pulled the brakes.',
    'Cancelled and cleared.',
  ],
  panic: [
    'WHOA! Panic stop — everything halted!',
    'Emergency brake pulled! Ask mode active.',
    'All errands stopped. Taking a breather.',
    'Everything paused and locked down.',
    'Full stop! Safe mode engaged.',
    'Stopped all workers immediately.',
    'Panic stop complete. Resting now.',
    'All clear — everything is paused.',
  ],
  paused: [
    'Taking a quick nap until resumed.',
    'Zzz... paused in the tray.',
    'Resting quietly. Wake me anytime.',
    'Paused — no background errands running.',
    'Power-nap mode engaged.',
    'Snoozing peacefully.',
    'Standing down until you resume.',
    'Cozy nap mode.',
  ],
  idle_sleep: [
    'Quiet here... catching a quick nap.',
    'Zzz... call me if you need me.',
    'Resting my petals.',
    'Idle for a bit — snoozing.',
    'Wake me with a keystroke!',
    'Cozy idle mode.',
    'Counting electric sheep...',
    'Resting quietly.',
  ],
  praise: [
    'Aww, thank you!',
    'You just made my pixels glow!',
    'Happy to help anytime!',
    'Best teammate ever!',
    'Sending tiny pixel hearts!',
    'Always here for you!',
    'That means a lot!',
    'Yay! Let us keep going!',
  ],
};

export function mapMiniEventToState(kind: MiniMascotEventKind): MascotState {
  switch (kind) {
    case 'summon':
      return 'wave';
    case 'typing':
      return 'idle';
    case 'queued':
    case 'running':
      return 'think';
    case 'streaming':
      return 'talk';
    case 'approval':
      return 'alarm';
    case 'done':
      return 'happy';
    case 'done_long':
      return 'dance';
    case 'failed':
      return 'pained';
    case 'cancelled':
      return 'sad';
    case 'panic':
      return 'alarm';
    case 'paused':
    case 'idle_sleep':
      return 'sleep';
    case 'praise':
      return 'love';
  }
}

export function emitMiniMascotBus(kind: MiniMascotEventKind): void {
  const state = mapMiniEventToState(kind);
  if (typeof window !== 'undefined' && window.mascot) {
    window.mascot.setState(state);
  } else {
    mascotBus.emit({ type: 'custom_state', state });
  }
}

export function isPraiseText(text: string): boolean {
  const low = text.trim().toLowerCase();
  return /\b(thanks|thank you|thx|good job|great job|nice work|awesome|love you|good bot|well done)\b/.test(low);
}

export class MiniBubblePicker {
  private lastByKind: Partial<Record<MiniMascotEventKind, number>> = {};
  private lastUnrequestedAt = 0;

  pickLine(
    kind: MiniMascotEventKind,
    ctx: MiniBubbleContext = {},
    requested = false,
  ): string | null {
    const now = Date.now();
    if (!requested && now - this.lastUnrequestedAt < 60_000) {
      return null;
    }

    const pool = EVENT_LINES[kind];
    let idx = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && this.lastByKind[kind] === idx) {
      idx = (idx + 1) % pool.length;
    }
    this.lastByKind[kind] = idx;
    if (!requested) {
      this.lastUnrequestedAt = now;
    }

    let line = pool[idx];
    if (kind === 'running' && ctx.step) {
      line = `${ctx.step}...`;
    } else if (kind === 'summon' && ctx.app) {
      const shortApp = ctx.app.replace(/\.exe$/i, '');
      if (shortApp) {
        line = `${pool[idx]} (${shortApp})`;
      }
    } else if ((kind === 'queued' || kind === 'done') && ctx.slash) {
      line = `${ctx.slash}: ${pool[idx]}`;
    }
    return line;
  }
}
