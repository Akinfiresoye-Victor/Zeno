import { NavigationTab } from '../types';
import { Theme } from '../ui/theme';
import { MascotContextSnapshot } from './types';

export type TopicKeyword =
  | 'python'
  | 'django'
  | 'react'
  | 'bug'
  | 'error'
  | 'test'
  | 'git'
  | 'sql'
  | 'agent'
  | 'design'
  | 'deploy'
  | 'scraping';

const TOPIC_PATTERNS: { key: TopicKeyword; regex: RegExp }[] = [
  { key: 'python', regex: /\b(python|pip|pytest|venv|pywebview|fastapi|flask)\b/i },
  { key: 'django', regex: /\b(django|orm|queryset|migration|manage\.py)\b/i },
  { key: 'react', regex: /\b(react|tsx|jsx|hook|useeffect|usestate|vite|tailwind)\b/i },
  { key: 'bug', regex: /\b(bug|broken|glitch|weird|crash|hang|freeze)\b/i },
  { key: 'error', regex: /\b(error|exception|traceback|failed|stacktrace|500|404)\b/i },
  { key: 'test', regex: /\b(test|tests|unit|spec|assert|coverage|lint)\b/i },
  { key: 'git', regex: /\b(git|commit|branch|merge|rebase|push|pull|diff)\b/i },
  { key: 'sql', regex: /\b(sql|sqlite|postgres|query|select|join|database|table)\b/i },
  { key: 'agent', regex: /\b(agent|zenobud|subagent|orchid|gladiolus|tool|prompt)\b/i },
  { key: 'design', regex: /\b(design|css|layout|color|theme|ui|ux|pixel|font)\b/i },
  { key: 'deploy', regex: /\b(deploy|build|bundle|docker|release|prod|server)\b/i },
  { key: 'scraping', regex: /\b(scrap|crawl|playwright|beautifulsoup|html|fetch)\b/i },
];

const PAGE_QUIPS: Record<NavigationTab, string[]> = {
  assistant: [
    'Ready whenever you are. Type away!',
    'I brought snacks. Actually, I brought pixels.',
    'Thinking cap: firmly attached to my bloom.',
    'Pro tip: type * in the box to pin a tool!',
    'Ask me anything. Well, ask Zeno. I just cheer.',
    'My favorite part is watching tokens stream in.',
    'Need a second pair of tiny pixel eyes on that?',
    'Standing by on chat duty. Bloom status: fluffy.',
  ],
  projects: [
    'A fresh project is a lovely little home for your work.',
    'Keep the instructions close and the knowledge closer.',
    'Project chats remember only what belongs to them.',
  ],
  study: [
    'Ready to turn those pages into progress.',
    'I can keep your book open while Thistle helps with questions.',
    'Two panes, one very focused little thistle.',
  ],
  ide: [
    'Thistle Editor is open! Let us write some clean code.',
    'Remember: Ctrl+S saves, and Test wakes up ZenoGladiolus!',
    'Manual terminal commands run straight through—no Orchid fuss.',
    'I am watching your syntax from the toolbar.',
    'Click Play on any runnable file to see it go!',
  ],
  files: [
    'So many neat folders! Do not mind me poking around.',
    'Looking for a file? I promise I did not eat it.',
    'Every codebase has at least one mystery config file.',
    'I love the smell of freshly saved source files.',
    'Click any file to inspect it—I will guard the list.',
    'Clean workspace, happy thistle.',
    'Ooh, structured directories! Very soothing.',
    'I am just checking if any files need moral support.',
  ],
  tools: [
    'Ooh, shiny tools! Can I hold the tiny wrench?',
    'Look at all those capabilities lined up.',
    'Orchid keeps the risky tools on a polite leash.',
    'Toolbelt status: dangerously well-organized.',
    'Pinning a tool in chat feels like equipping a power-up.',
    'So many buttons, so little time.',
    'I read the tool descriptions for fun.',
    'Every good assistant needs a reliable toolbox.',
  ],
  memory: [
    'Reading my own brain lobes. Weirdly ticklish!',
    'Ah yes, long-term memory. Let us see what I remember.',
    'Careful, those lobes hold the good stuff!',
    'I try to remember your stack preferences automatically.',
    'Memory check: still 100% loyal to your projects.',
    'Like a little digital diary, minus the padlock.',
    'Organizing thoughts into neat little lobes.',
    'Wait, did I really remember that? Neat!',
  ],
  settings: [
    'Ooh, knobs and switches! Do not break the theme!',
    'Trying on a new coat of paint?',
    'API keys safe and sound. Good call.',
    'Lite mode gives me a well-earned nap in the corner.',
    'Settings: where every good app gets its personality.',
    'Pick a workspace, pick a vibe.',
    'Four themes and I look good in all of them.',
    'Tweaking the dials to perfection.',
  ],
  mascot: [
    'Hey! That is my closet you are looking through!',
    'Ooh, dress-up time! Do I get a tiny hat?',
    'Be honest: does this bloom color bring out my eyes?',
    'Wardrobe check! Mix and match whatever you like.',
    'I can rock a suit AND fairy wings. Try me.',
    'Click the state buttons—I will strike a pose!',
    'Thanks for customizing me! I am Bud, your pixel pal.',
    'Wait, can we try the sunglasses? Please?',
  ],
  mini: [
    'Thistle Mini is ready for a quick task!',
    'A tiny helper for your everyday errands.',
    'Need a hand? Send Mini a quick request.',
    'Small window, big helpful energy.',
  ],
};

const TASK_RUNNING_QUIPS: string[] = [
  'Hold my petals, I am doing a big think!',
  'Flipping through my tiny notebook as fast as I can...',
  'Thinking... do not distract the plant!',
  'Putting on my study glasses—give me a sec!',
  'Checking every corner of my pixel brain for this!',
  'Working on it! *quietly turns a page*',
];

const RANDOM_THOUGHTS: string[] = [
  'Wait... did I leave the virtual oven on?',
  'I wonder what clouds taste like. Probably static.',
  'Fun fact: I have exactly 320 pixels of pure charm.',
  'Sometimes I stare at the scrollbar and wonder where it goes.',
  'If a pixel falls in a canvas, does anyone hear it?',
  'Do you ever just... photosynthesize? No? Just me?',
  'I tried counting to infinity once. Got to 42 and took a nap.',
  'Your cursor moves very fast. Are you chasing a bug?',
  'Plot twist: the real treasure was the RAM we saved along the way.',
  'Beep boop. Wait, I am not a robot, I am a thistle.',
  'I bet there is a cool variable name hiding in your clipboard.',
  'Today feels like a great day to ship something weird and cool.',
  'My leaves are tingling. That means good code is nearby.',
  'Shhh... I am listening to the CPU fan sing.',
  'Have you drank water today? Asking for a leafy friend.',
  'I could totally fight a semicolon and win.',
];

const HOORAY_QUIPS: string[] = [
  'Hooray! We did it!',
  'Hooray!! Nailed it!',
  'Hooray! All done!',
  'Hooray! *tiny victory dance*',
];

const KEYWORD_QUIPS: Record<TopicKeyword, string[]> = {
  python: [
    'Python! Mind the indentation—my leaves are sensitive.',
    'import antigravity... wait, wrong app.',
    'Snakes and thistles get along surprisingly well.',
    'Pythonic! Clean, readable, and cozy.',
  ],
  django: [
    'Django! Batteries included, bloom included.',
    'Migrations going smoothly? Crossing my tiny fingers.',
    'ORM queries looking crisp today.',
    'Django templates and pixel sprites—classic duo.',
  ],
  react: [
    'React! Careful not to anger the dependency array.',
    'Hooks all the way down.',
    'Re-rendering... just kidding, I am on a canvas!',
    'JSX + Tailwind = speedy UI magic.',
  ],
  bug: [
    'A bug?! Let me squint at it menacingly.',
    'Bugs fear a calm debugger and a good cup of tea.',
    'We will squash it. Gently, or with a tiny sword.',
    'It is not a bug, it is an undocumented surprise.',
  ],
  error: [
    'Oof, an error. Shake it off, we got this!',
    'Read the traceback from the bottom up—classic trick.',
    'Red text is just the computer asking for a hug.',
    'Errors happen to the best of us. Even me.',
  ],
  test: [
    'Writing tests? Truly noble behavior.',
    'Green checkmarks are my favorite color.',
    'Edge cases cannot hide forever!',
    'Assert(thistle.isCute === true). Passed!',
  ],
  git: [
    'Commit early, commit often, never force-push main.',
    'A clean git diff is a work of art.',
    'Merge conflicts? Take a deep breath.',
    'Checking git status like checking the fridge.',
  ],
  sql: [
    'SELECT * FROM snacks WHERE crunchy = true;',
    'Do not forget the WHERE clause on that UPDATE!',
    'Joins upon joins. Very relational.',
    'Database queries looking sharp!',
  ],
  agent: [
    'ZenoBud and Orchid are on the case!',
    'Teamwork makes the agentic dream work.',
    'I am technically the cutest member of the agent team.',
    'Verifying twice, acting once.',
  ],
  design: [
    'Ooh, pixel-perfect aesthetics! My favorite.',
    'Contrast, spacing, and a dash of thistle purple.',
    'Good design feels effortless.',
    'Aligning pixels is basically my cardio.',
  ],
  deploy: [
    'Shipping time! Fingers crossed for zero warnings.',
    'Production build looking sleek.',
    'From localhost to the world!',
    'Bundle size check: still light as a petal.',
  ],
  scraping: [
    'Web scraping! Respecting robots.txt, I hope.',
    'Parsing HTML tags like picking petals.',
    'Careful out there in the wild DOM.',
    'Data extraction in progress—beep boop.',
  ],
};

const EXTENSION_QUIPS: Record<string, string[]> = {
  '.py': ['A .py file! Time for some Python magic.', 'Snake-language file spotted.'],
  '.tsx': ['A .tsx file! Components and types in harmony.', 'React + TypeScript—my home turf!'],
  '.ts': ['TypeScript! Strict types keep me safe.', 'Zero any, maximum confidence.'],
  '.md': ['Markdown! Clean docs make everyone happy.', 'Reading notes in .md format.'],
  '.pdf': ['A .pdf! Fancy document detected.', 'Flipping through a PDF—very official.'],
  '.csv': ['A .csv! Rows and columns as far as the eye can see.', 'Spreadsheet fuel!'],
  '.json': ['Curly braces everywhere! Classic .json.', 'Config or data? Either way, valid!'],
};

const THEME_QUIPS: Record<Theme, string[]> = {
  dark: ['Back to pure dark mode. Sleek and dramatic!'],
  light: ['Whoa, bright! Let me adjust my tiny pixel eyes.'],
  grey: ['Grey theme! Smooth, balanced, and easy on the eyes.'],
  abyss: ['Abyss mode! Deep ocean vibes—I feel like a sea thistle.'],
  forest: ['Forest theme! Fresh leaves and focused reading.'],
  violet: ['Violet theme! A little twilight for your workspace.'],
};

class MascotContextStore {
  private state: MascotContextSnapshot = {
    page: 'assistant',
    chatStatus: 'idle',
    recentMessages: [],
    recentExtensions: [],
    workspaceName: null,
    messageCountInSession: 0,
    lastTheme: null,
  };

  private lastSpoken = '';

  getSnapshot(): MascotContextSnapshot {
    return {
      ...this.state,
      recentMessages: [...this.state.recentMessages],
      recentExtensions: [...this.state.recentExtensions],
    };
  }

  setPage(page: NavigationTab): void {
    this.state.page = page;
  }

  setChatStatus(status: 'idle' | 'thinking' | 'streaming'): void {
    this.state.chatStatus = status;
  }

  setWorkspaceName(path: string | null): void {
    if (!path) {
      this.state.workspaceName = null;
      return;
    }
    const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
    this.state.workspaceName = parts[parts.length - 1] || path;
  }

  recordUserMessage(text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.state.recentMessages = [...this.state.recentMessages.slice(-5), trimmed];
    this.state.messageCountInSession += 1;
  }

  recordFileExtension(extOrPath: string): void {
    const clean = extOrPath.trim().toLowerCase();
    const match = clean.match(/\.[a-z0-9]+$/);
    const ext = match ? match[0] : clean.startsWith('.') ? clean : '';
    if (!ext) return;
    this.state.recentExtensions = [
      ext,
      ...this.state.recentExtensions.filter((e) => e !== ext),
    ].slice(0, 5);
  }

  setLastTheme(theme: Theme): void {
    this.state.lastTheme = theme;
  }

  detectTopics(): TopicKeyword[] {
    const corpus = this.state.recentMessages.join(' ');
    if (!corpus) return [];
    const found: TopicKeyword[] = [];
    for (const item of TOPIC_PATTERNS) {
      if (item.regex.test(corpus)) {
        found.push(item.key);
      }
    }
    return found;
  }

  private pickNonRepeating(pool: string[]): string {
    if (pool.length === 0) return '';
    if (pool.length === 1) {
      this.lastSpoken = pool[0];
      return pool[0];
    }
    const filtered = pool.filter((q) => q !== this.lastSpoken);
    const choice = filtered[Math.floor(Math.random() * filtered.length)] || pool[0];
    this.lastSpoken = choice;
    return choice;
  }

  pickThemeQuip(theme: Theme): string {
    return this.pickNonRepeating(THEME_QUIPS[theme] || PAGE_QUIPS.settings);
  }

  pickTaskQuip(): string {
    return this.pickNonRepeating(TASK_RUNNING_QUIPS);
  }

  pickHoorayQuip(): string {
    return this.pickNonRepeating(HOORAY_QUIPS);
  }

  pickContextualQuip(): string {
    const hour = new Date().getHours();
    const topics = this.detectTopics();
    const ext = this.state.recentExtensions[0];

    const candidates: string[] = [
      ...PAGE_QUIPS[this.state.page],
      ...RANDOM_THOUGHTS,
      ...RANDOM_THOUGHTS,
    ];

    // Weight by topic keywords
    for (const t of topics) {
      candidates.push(...KEYWORD_QUIPS[t], ...KEYWORD_QUIPS[t]);
    }

    // Weight by recent file extension on Files or Chat
    if (ext && EXTENSION_QUIPS[ext]) {
      candidates.push(...EXTENSION_QUIPS[ext], ...EXTENSION_QUIPS[ext]);
    }

    // Late night quips
    if (hour >= 23 || hour < 5) {
      candidates.push(
        'Getting pretty late... remember to rest your eyes soon!',
        'Night owl hours! Do not forget a sip of water.',
        'Even pixels get sleepy after midnight.',
      );
    }

    // Long chat session quips
    if (this.state.messageCountInSession >= 8) {
      candidates.push(
        'Long session today! Time for a quick shoulder stretch?',
        'We have been chatting up a storm—stretching my leaves!',
      );
    }

    // Workspace shoutout
    if (this.state.workspaceName && Math.random() < 0.2) {
      candidates.push(`Working in ${this.state.workspaceName} today!`);
    }

    return this.pickNonRepeating(candidates);
  }
}

export const mascotContext = new MascotContextStore();
