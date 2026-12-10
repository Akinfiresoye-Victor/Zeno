import type { NavigationTab } from '../types';
import type { Theme } from '../ui/theme';
import type { MascotContextSnapshot } from './types';

/* -------------------------------------------------------------------------- */
/*  Tunable settings (change a number here instead of hunting through code)   */
/* -------------------------------------------------------------------------- */

const MAX_RECENT_MESSAGES = 5;
const MAX_RECENT_EXTENSIONS = 5;
const MAX_MESSAGE_CHARS = 2000; // protects the regexes from giant pasted logs
const QUIP_HISTORY_SIZE = 12; // how many recent quips we refuse to repeat
const LONG_SESSION_THRESHOLD = 8;
const MAX_TOPIC_WEIGHT = 6; // stops one topic from drowning out everything else

/* -------------------------------------------------------------------------- */
/*  Topic detection                                                           */
/* -------------------------------------------------------------------------- */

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
  | 'scraping'
  | 'docker'
  | 'api'
  | 'security'
  | 'performance'
  | 'llm'
  | 'docs'
  | 'refactor'
  | 'async';

// Note: \w* means "any number of extra letters", so scrap\w* matches
// scrape, scraper, scraping, scrapy... The old /\b(scrap)\b/ matched none of those.
const TOPIC_PATTERNS: { key: TopicKeyword; regex: RegExp }[] = [
  { key: 'python', regex: /\b(python|pip3?|pytest|venv|virtualenv|pywebview|fastapi|flask|pandas|numpy|conda|pyproject)\b/i },
  { key: 'django', regex: /\b(django|orm|querysets?|migrations?|manage\.py|drf|serializers?|viewsets?)\b/i },
  { key: 'react', regex: /\b(react|tsx|jsx|hooks?|useeffect|usestate|usememo|usecallback|vite|tailwind)\b/i },
  { key: 'bug', regex: /\b(bugs?|buggy|broken|glitch\w*|weird|crash\w*|hangs?|hanging|freez\w*|frozen|stuck)\b/i },
  { key: 'error', regex: /\b(errors?|exceptions?|traceback|fail(?:ed|s|ing|ure)?|stack ?trace|timeouts?|500|404|401|403)\b/i },
  { key: 'test', regex: /\b(tests?|testing|unit|specs?|assert\w*|coverage|lint\w*|mock\w*|fixtures?)\b/i },
  { key: 'git', regex: /\b(git|github|commits?|branch(?:es)?|merge|merging|rebase|push|pull|diff|stash|checkout)\b/i },
  { key: 'sql', regex: /\b(sql|sqlite|postgres(?:ql)?|mysql|quer(?:y|ies)|select|joins?|databases?|tables?|schema)\b/i },
  { key: 'agent', regex: /\b(agents?|zenobud|subagents?|orchid|gladiolus|tools?|prompts?|langchain|langgraph|rag|mcp)\b/i },
  { key: 'design', regex: /\b(design|css|layout|colou?rs?|theme|ui|ux|pixel|fonts?|figma|animation|responsive)\b/i },
  { key: 'deploy', regex: /\b(deploy\w*|build|bundle|release|prod|production|server|hosting)\b/i },
  { key: 'scraping', regex: /\b(scrap\w*|crawl\w*|playwright|selenium|beautifulsoup|bs4|html|fetch|selectors?|xpath)\b/i },
  { key: 'docker', regex: /\b(docker\w*|containers?|compose|kubernetes|k8s)\b/i },
  { key: 'api', regex: /\b(apis?|endpoints?|rest|graphql|webhooks?|cors)\b/i },
  { key: 'security', regex: /\b(security|auth|authentication|authorization|oauth|jwt|passwords?|encrypt\w*|secrets?|vulnerab\w*|xss|csrf)\b/i },
  { key: 'performance', regex: /\b(performance|slow|latency|optimi[sz]\w*|cach(?:e|ing)|profil\w*|bottleneck|laggy|lag)\b/i },
  { key: 'llm', regex: /\b(llms?|gpt|claude|ollama|groq|openai|gemini|embeddings?|tokens?|inference|context window)\b/i },
  { key: 'docs', regex: /\b(docs?|documentation|readme|docstrings?)\b/i },
  { key: 'refactor', regex: /\b(refactor\w*|cleanup|clean up|rename|restructure|tech debt|spaghetti)\b/i },
  { key: 'async', regex: /\b(async|await|asyncio|threads?|threading|concurren\w*|parallel|race condition|deadlock|sockets?|websockets?)\b/i },
];

/* -------------------------------------------------------------------------- */
/*  Quip text                                                                 */
/* -------------------------------------------------------------------------- */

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
    'Chat window open, petals polished.',
    'Take your time. I will not blink. I have no eyelids.',
    'Big question or tiny question, both are welcome.',
    'Tokens streaming in is basically rain for my leaves.',
  ],
  projects: [
    'A fresh project is a lovely little home for your work.',
    'Keep the instructions close and the knowledge closer.',
    'Project chats remember only what belongs to them.',
    'Each project gets its own little corner. Very tidy.',
    'Instructions here, knowledge there, magic in the middle.',
    'Starting something new? I love the smell of a blank project.',
    'Organized projects make for a very happy thistle.',
  ],
  study: [
    'Ready to turn those pages into progress.',
    'I can keep your book open while Thistle helps with questions.',
    'Two panes, one very focused little thistle.',
    'Highlighters down, curiosity up!',
    'Reading is just slow-motion downloading. Keep going!',
    'Notes today, mastery tomorrow.',
    'I will be the tiny bookmark in your brain.',
  ],
  ide: [
    'Thistle Editor is open! Let us write some clean code.',
    'Remember: Ctrl+S saves, and Test wakes up ZenoGladiolus!',
    'Manual terminal commands run straight through—no Orchid fuss.',
    'I am watching your syntax from the toolbar.',
    'Click Play on any runnable file to see it go!',
    'Tabs or spaces? I refuse to take sides. Loudly.',
    'Save often. Your future self sends thanks.',
    'Syntax highlighting makes everything prettier, even me.',
    'A clean function is a happy function.',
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
    'Folders inside folders inside folders... a nesting doll of code!',
    'Somewhere in here is a file named final_v2_REAL. I can feel it.',
    'Peeking at the file tree like a very small librarian.',
    'Hidden files? I will keep your secrets.',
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
    'Hammers, wrenches, and API calls. A lovely toolbox.',
    'The more tools, the more ways to say yes.',
    'I would never press the big red button. Probably.',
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
    'Each lobe is a little shelf of remembered things.',
    'Forgetting is fine. Notes are better.',
    'I keep the important stuff close to the roots.',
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
    'Dark mode, light mode, thistle mode. All valid.',
    'Please keep API keys out of screenshots. Leafy advice!',
    'A good setup saves a thousand clicks.',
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
    'Ta-da! The fashion show starts now.',
    'Do not tell the other thistles, but I love this closet.',
    'Hat, wings, or sunglasses? Why not all three?',
    'Pixel fashion is serious business.',
  ],
  mini: [
    'Thistle Mini is ready for a quick task!',
    'A tiny helper for your everyday errands.',
    'Need a hand? Send Mini a quick request.',
    'Small window, big helpful energy.',
    'Quick question? Quick answer. That is the Mini way.',
    'Summoned and ready. Where is the errand?',
    'Small tasks add up to big progress.',
  ],
  help: [
    'Welcome to the ZenoThistle Library! Search any guide or filter by category.',
    'Checking the Ollama Low-to-Ultra shelf... every tier is tuned to stay snappy!',
    'Psst—hover a theme in the left sidebar to preview it live before picking!',
    'Ctrl+\\ toggles Split View anytime, and Scratchpad lives in scratchfiles/.',
    'Reading the reference manual with you. Let me know if anything looks unfamiliar!',
  ],
};

const TASK_RUNNING_QUIPS: string[] = [
  'Hold my petals, I am doing a big think!',
  'Flipping through my tiny notebook as fast as I can...',
  'Thinking... do not distract the plant!',
  'Putting on my study glasses—give me a sec!',
  'Checking every corner of my pixel brain for this!',
  'Working on it! *quietly turns a page*',
  'Rummaging through my leafy filing cabinet...',
  'Crunching numbers. Mostly pixels, a few digits.',
  'Almost there... probably... maybe... yes!',
  'Tiny gears turning. Please enjoy the tiny gear noise.',
  'Reading, thinking, nibbling a petal. Hang tight!',
  'One moment! My bloom is booting up.',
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
  'Have you had some water today? Asking for a leafy friend.',
  'I could totally fight a semicolon and win.',
  'If I had a keyboard, my first word would be semicolon.',
  'Do clouds have version control?',
  'I have never met a rubber duck I did not like.',
  'Somewhere, a developer is naming a variable temp2. Be kind to them.',
  'What if tabs and spaces are just two kinds of petals?',
  'Pixels are just very small squares with big dreams.',
  'The best code is the code you do not have to write.',
  'I once saw a function with 400 lines. I needed a nap.',
  'I like it when the build goes green. It matches my stem.',
  'Every great app started as a messy first draft.',
  'Take a breath. Unclench your jaw. Relax your shoulders. Thistle approved.',
  'Is it a feature if it happens every time? Asking for a bug.',
  'My favorite keyboard shortcut is the one that saves your work.',
  'Small steps, tiny commits, big results.',
  'Do not forget to blink. Screens are sneaky.',
];

const HOORAY_QUIPS: string[] = [
  'Hooray! We did it!',
  'Hooray!! Nailed it!',
  'Hooray! All done!',
  'Hooray! *tiny victory dance*',
  'Hooray! Gold star for us!',
  'Hooray! That went smoothly!',
  'Hooray! Petals up!',
  'Hooray! Another one bites the dust!',
];

// Shown when something fails. Gentle, never mocking.
const COMFORT_QUIPS: string[] = [
  'Oof. That one did not go as planned. Want to try again?',
  'It happens! Even the tallest thistles trip sometimes.',
  'Do not worry, we will figure it out together.',
  'A failure is just a plot twist with a red font.',
  'Deep breath. Read the message slowly. It usually tells the truth.',
  'Not your fault, not my fault. Probably the semicolon.',
  'Every developer has seen this screen. You are in good company.',
  'Small setback. Big comeback. I believe in you!',
];

const GREETING_QUIPS: Record<TimeSlot, string[]> = {
  morning: [
    'Good morning! My bloom is fully open.',
    'Rise and shine! Time to photosynthesize and ship.',
    'Morning! Coffee first, bugs second.',
    'A fresh day and a fresh pixel. Let us go!',
  ],
  afternoon: [
    'Good afternoon! Still blooming strong.',
    'Hey there! Hope lunch was a good one.',
    'Afternoon check-in: petals up, spirits up!',
    'Welcome back! The code missed you.',
  ],
  evening: [
    'Good evening! Cozy coding hours begin.',
    'Evening! The sunset looks good on my leaves.',
    'Hey! Time for some quiet, focused work.',
    'Welcome back! Let us make this evening count.',
  ],
  lateNight: [
    'Burning the midnight oil? I will keep the lamp warm.',
    'Late night session! Remember to drink some water.',
    'Hello, night owl. I brought tiny pixel blankets.',
    'Quiet hours, loud ideas. Let us go.',
  ],
};

const KEYWORD_QUIPS: Record<TopicKeyword, string[]> = {
  python: [
    'Python! Mind the indentation—my leaves are sensitive.',
    'import antigravity... wait, wrong app.',
    'Snakes and thistles get along surprisingly well.',
    'Pythonic! Clean, readable, and cozy.',
    'Remember to activate the venv. Future you will be grateful.',
    'Readability counts. That one is straight from the Zen of Python.',
    'There should be one obvious way to do it. Usually.',
  ],
  django: [
    'Django! Batteries included, bloom included.',
    'Migrations going smoothly? Crossing my tiny fingers.',
    'ORM queries looking crisp today.',
    'Django templates and pixel sprites—classic duo.',
    'Did you run makemigrations AND migrate? Asking from experience.',
    'select_related is a gift. Use it wisely.',
    'Fat models, thin views, happy thistle.',
  ],
  react: [
    'React! Careful not to anger the dependency array.',
    'Hooks all the way down.',
    'Re-rendering... just kidding, I am on a canvas!',
    'JSX + Tailwind = speedy UI magic.',
    'A missing key prop is a warning that never forgets.',
    'State goes up, props come down. Gravity for components.',
    'useEffect: powerful, and also a little bit mischievous.',
  ],
  bug: [
    'A bug?! Let me squint at it menacingly.',
    'Bugs fear a calm debugger and a good cup of tea.',
    'We will squash it. Gently, or with a tiny sword.',
    'It is not a bug, it is an undocumented surprise.',
    'Step one: reproduce it. Step two: do a little victory dance.',
    'When in doubt, print it out. No shame in print debugging.',
    'Explain the bug to a rubber duck. It works more often than you think.',
  ],
  error: [
    'Oof, an error. Shake it off, we got this!',
    'Read the traceback from the bottom up—classic trick.',
    'Red text is just the computer asking for a hug.',
    'Errors happen to the best of us. Even me.',
    'The last line of the traceback is usually the real clue.',
    'Copy the exact error message. Details are everything.',
    'Check the line number, then check the line above it too.',
  ],
  test: [
    'Writing tests? Truly noble behavior.',
    'Green checkmarks are my favorite color.',
    'Edge cases cannot hide forever!',
    'Assert(thistle.isCute === true). Passed!',
    'A failing test is a friend telling you the truth.',
    'Test one thing at a time. Tiny tests, tiny worries.',
    'Mocks are just actors. Do not forget the real show.',
  ],
  git: [
    'Commit early, commit often, never force-push main.',
    'A clean git diff is a work of art.',
    'Merge conflicts? Take a deep breath.',
    'Checking git status like checking the fridge.',
    'Write commit messages for the person reading them in six months.',
    'Branches are cheap. Make one before you experiment.',
    'git stash: the underrated hiding spot for half-finished ideas.',
  ],
  sql: [
    'SELECT * FROM snacks WHERE crunchy = true;',
    'Do not forget the WHERE clause on that UPDATE!',
    'Joins upon joins. Very relational.',
    'Database queries looking sharp!',
    'An index is like a tab in a book. Very handy.',
    'Back up first, DELETE later. Always in that order.',
    'EXPLAIN is the flashlight of slow queries.',
  ],
  agent: [
    'ZenoBud and Orchid are on the case!',
    'Teamwork makes the agentic dream work.',
    'I am technically the cutest member of the agent team.',
    'Verifying twice, acting once.',
    'A clear prompt is half the job done.',
    'Give an agent a small tool and a clear goal. Magic follows.',
    'Agents are like interns: wonderful with good instructions.',
  ],
  design: [
    'Ooh, pixel-perfect aesthetics! My favorite.',
    'Contrast, spacing, and a dash of thistle purple.',
    'Good design feels effortless.',
    'Aligning pixels is basically my cardio.',
    'White space is not wasted space. It lets things breathe.',
    'Check it on a small screen too. Phones are everywhere.',
    'Consistency is the secret ingredient of nice interfaces.',
  ],
  deploy: [
    'Shipping time! Fingers crossed for zero warnings.',
    'Production build looking sleek.',
    'From localhost to the world!',
    'Bundle size check: still light as a petal.',
    'Never deploy on a Friday evening. Ancient wisdom.',
    'Check your environment variables before you press the button.',
    'Have a rollback plan. Parachutes are for optimists AND pessimists.',
  ],
  scraping: [
    'Web scraping! Respecting robots.txt, I hope.',
    'Parsing HTML tags like picking petals.',
    'Careful out there in the wild DOM.',
    'Data extraction in progress—beep boop.',
    'Be polite: add delays so you do not hammer the server.',
    'Websites change their layout without warning. Keep selectors flexible.',
    'Always check if there is an official API first.',
  ],
  docker: [
    'Docker! A tiny shipping container for your code.',
    'It works on my machine, and now it works in my container too.',
    'Small images, fast builds, happy thistle.',
    'Do not forget a .dockerignore. Your build will thank you.',
    'Containers are like lunch boxes. Everything neatly packed.',
  ],
  api: [
    'APIs! The polite way for programs to chat.',
    'Status codes are just moods: 200 happy, 404 lost, 500 oops.',
    'Version your endpoints. Future you will say thanks.',
    'Validate the input. Never trust a stranger on the internet.',
    'A good error response explains what went wrong, kindly.',
  ],
  security: [
    'Security! Keep secrets out of git. Always.',
    'Never log passwords. Not even for a second.',
    'Hash passwords, do not store them as plain text.',
    'Environment variables are great hiding places for keys.',
    'Trust nothing from the client. Verify on the server.',
  ],
  performance: [
    'Performance! Measure first, optimize second.',
    'Premature optimization is the root of many headaches.',
    'Caching: the art of remembering so you do not redo.',
    'Slow? Profile it. Guessing is for fortune cookies.',
    'Fewer database queries, more happy users.',
  ],
  llm: [
    'LLMs! Remember: good context in, good answers out.',
    'Tokens are like postage. Every word costs a little.',
    'Local models with Ollama? Privacy and snacks.',
    'Always double-check what a model tells you. Even me.',
    'Temperature low for precision, high for creativity.',
  ],
  docs: [
    'Docs! The kindest gift you can give your future self.',
    'A good README is a handshake with new readers.',
    'Document the why, not just the what.',
    'Examples in docs are worth a thousand explanations.',
    'Docstrings: tiny love notes inside your code.',
  ],
  refactor: [
    'Refactoring! Same behavior, nicer code. Very zen.',
    'Run the tests before AND after. Safety net first.',
    'Rename things until they are honest.',
    'Small refactors, small commits. Big cleanups hide big surprises.',
    'Spaghetti code is just pasta waiting to be organized.',
  ],
  async: [
    'Async! Doing many things while waiting for one thing.',
    'Do not forget to await. A missing await is a silent gremlin.',
    'Race conditions only happen when nobody is watching.',
    'Threads, sockets, tasks... my leaves are spinning!',
    'Do not block the event loop. It has places to be.',
  ],
};

const EXTENSION_QUIPS: Record<string, string[]> = {
  '.py': ['A .py file! Time for some Python magic.', 'Snake-language file spotted.', 'Python file open. Mind the indentation!'],
  '.tsx': ['A .tsx file! Components and types in harmony.', 'React + TypeScript—my home turf!'],
  '.ts': ['TypeScript! Strict types keep me safe.', 'Zero any, maximum confidence.'],
  '.js': ['JavaScript! Where anything can be anything.', 'A .js file. Let us hope it behaves.'],
  '.jsx': ['A .jsx file! HTML dressed up inside JavaScript.', 'Components, components everywhere.'],
  '.html': ['HTML! The skeleton of the web.', 'Angle brackets as far as the eye can see.'],
  '.css': ['CSS! Making things pretty, one rule at a time.', 'Specificity wars? I stay neutral.'],
  '.sql': ['A .sql file! Tables and queries await.', 'Careful with that DELETE. I am watching.'],
  '.md': ['Markdown! Clean docs make everyone happy.', 'Reading notes in .md format.'],
  '.pdf': ['A .pdf! Fancy document detected.', 'Flipping through a PDF—very official.'],
  '.csv': ['A .csv! Rows and columns as far as the eye can see.', 'Spreadsheet fuel!'],
  '.json': ['Curly braces everywhere! Classic .json.', 'Config or data? Either way, valid!'],
  '.yml': ['YAML! Indentation matters here too.', 'A .yml file. Spaces, never tabs!'],
  '.yaml': ['YAML! Indentation matters here too.', 'A .yaml file. Spaces, never tabs!'],
  '.toml': ['A .toml file! Tidy config, tidy mind.'],
  '.env': ['An .env file! Keep it secret, keep it out of git.', 'Secrets live here. I will not peek. Much.'],
  '.sh': ['A shell script! Power and responsibility.', 'Quote your variables. Always quote your variables.'],
  '.ipynb': ['A notebook! Experiments in tiny cells.', 'Run the cells in order, my friend.'],
  '.txt': ['A plain .txt file. Humble and honest.'],
  '.log': ['A .log file! Time to read the story of what happened.', 'Logs: the diary of your program.'],
  '.gitignore': ['A .gitignore! The bouncer for your repository.'],
  '.lock': ['A lock file! Please do not edit this one by hand.'],
  '.png': ['A .png! A picture is worth a thousand tokens.'],
  '.svg': ['An .svg! Sharp at any size, like me.'],
  '.rs': ['Rust! The borrow checker is watching.', 'Memory safety and a cozy crab.'],
  '.go': ['Go! Simple, fast, and full of goroutines.'],
};

const THEME_QUIPS: Record<Theme, string[]> = {
  dark: [
    'Back to pure dark mode. Sleek and dramatic!',
    'Dark mode: easier on the eyes, harder on the bugs.',
    'Lights out! Now the pixels glow.',
  ],
  light: [
    'Snow theme! Catching tiny pixel snowflakes—watch me play!',
    'Cozy winter snow & Christmas vibes! Where is my tiny scarf?',
    'Look at it snow! Crisp, bright, and festive.',
  ],
  grey: [
    'Grey theme! Smooth, balanced, and easy on the eyes.',
    'Grey is the new calm.',
    'Neutral, steady, and very professional.',
  ],
  abyss: [
    'Abyss mode! Deep ocean vibes—I feel like a sea thistle.',
    'Into the deep we go. Look at those drifting ocean motes.',
    'Abyss: where the pixels glow like deep-sea fish.',
  ],
  forest: [
    'Feel that forest breeze? My leaves are dancing!',
    'Forest theme! Fresh pine, drifting leaves, and focused reading.',
    'Ahh, home sweet home. Lots of green and gentle wind here.',
  ],
  violet: [
    'Violet theme! A little twilight for your workspace.',
    'Violet! My favorite shade of thistle.',
    'Purple power activated.',
  ],
};

type TimeSlot = 'morning' | 'afternoon' | 'evening' | 'lateNight';

const TIME_QUIPS: Record<TimeSlot, string[]> = {
  morning: [
    'Morning brain is the best brain. Use it well!',
    'Fresh day, fresh commits.',
    'Breakfast first? Code tastes better on a full stomach.',
  ],
  afternoon: [
    'Afternoon slump? A stretch and some water will help.',
    'Halfway through the day. Keep going!',
    'A short walk can fix more bugs than staring can.',
  ],
  evening: [
    'Evening focus mode: engaged.',
    'The day is winding down. Wrap up something small and satisfying.',
    'Golden hour for good ideas.',
  ],
  lateNight: [
    'Getting pretty late... remember to rest your eyes soon!',
    'Night owl hours! Do not forget a sip of water.',
    'Even pixels get sleepy after midnight.',
    'Tired code is buggy code. Sleep is a feature.',
    'The bug will still be there tomorrow. It is very loyal.',
  ],
};

const MONDAY_QUIPS: string[] = [
  'Monday! A fresh start with a full coffee pot.',
  'New week, clean slate, shiny commits.',
  'Mondays are just Fridays wearing a disguise.',
];

const FRIDAY_QUIPS: string[] = [
  'Friday! Almost weekend time.',
  'Friday energy: ship it, then rest.',
  'Maybe skip the risky deploy today? Just a thought.',
];

const WEEKEND_QUIPS: string[] = [
  'Weekend coding? Respect. Do not forget to rest too!',
  'Passion projects taste better on weekends.',
  'No meetings today. Just you, me, and the editor.',
  'Weekend mode: relaxed shoulders, curious mind.',
];

const LONG_SESSION_QUIPS: string[] = [
  'Long session today! Time for a quick shoulder stretch?',
  'We have been chatting up a storm—stretching my leaves!',
  'Maybe a short break? Your eyes deserve one.',
  'Look at something far away for twenty seconds. Doctor thistle orders.',
];

function workspaceQuips(name: string): string[] {
  return [
    `Working in ${name} today!`,
    `${name} is looking cozy.`,
    `Another day, another improvement in ${name}.`,
    `I have a good feeling about ${name}.`,
  ];
}

/* -------------------------------------------------------------------------- */
/*  Small helpers                                                             */
/* -------------------------------------------------------------------------- */

interface WeightedQuip {
  text: string;
  weight: number;
}

function getTimeSlot(hour: number): TimeSlot {
  if (hour >= 23 || hour < 5) return 'lateNight';
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

// Adds a whole group of quips and splits the group's weight evenly between
// them, so a group with 30 lines does not beat a group with 5 lines just
// because it is longer.
function addGroup(target: WeightedQuip[], quips: string[], groupWeight: number): void {
  if (quips.length === 0 || groupWeight <= 0) return;
  const each = groupWeight / quips.length;
  for (const text of quips) target.push({ text, weight: each });
}

export interface MascotContextOptions {
  /** Replace Math.random (useful for tests). Must return a number from 0 up to, but not including, 1. */
  rng?: () => number;
  /** Replace the clock (useful for tests). */
  now?: () => Date;
}

/* -------------------------------------------------------------------------- */
/*  The store                                                                 */
/* -------------------------------------------------------------------------- */

export class MascotContextStore {
  private state: MascotContextSnapshot = {
    page: 'assistant',
    chatStatus: 'idle',
    recentMessages: [],
    recentExtensions: [],
    workspaceName: null,
    messageCountInSession: 0,
    lastTheme: null,
  };

  private recentlySpoken: string[] = [];
  private readonly rng: () => number;
  private readonly now: () => Date;

  constructor(options: MascotContextOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.now = options.now ?? (() => new Date());
  }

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
    const trimmed = text.trim().slice(0, MAX_MESSAGE_CHARS);
    if (!trimmed) return;
    // Add the new message first, THEN keep only the newest few.
    this.state.recentMessages = [...this.state.recentMessages, trimmed].slice(-MAX_RECENT_MESSAGES);
    this.state.messageCountInSession += 1;
  }

  recordFileExtension(extOrPath: string): void {
    const clean = extOrPath.trim().toLowerCase();
    const match = clean.match(/\.[a-z0-9]+$/);
    if (!match) return;
    const ext = match[0];
    this.state.recentExtensions = [
      ext,
      ...this.state.recentExtensions.filter((e) => e !== ext),
    ].slice(0, MAX_RECENT_EXTENSIONS);
  }

  setLastTheme(theme: Theme): void {
    this.state.lastTheme = theme;
  }

  /** Call this when the user starts a brand new session or clears the chat. */
  resetSession(): void {
    this.state.recentMessages = [];
    this.state.messageCountInSession = 0;
    this.state.chatStatus = 'idle';
  }

  /** Which topics showed up in the recent messages (in TOPIC_PATTERNS order). */
  detectTopics(): TopicKeyword[] {
    const scores = this.scoreTopics();
    return TOPIC_PATTERNS.map((p) => p.key).filter((key) => scores.has(key));
  }

  // Checks each message on its own. The newest message counts triple, because
  // what you are talking about right now matters more than five messages ago.
  private scoreTopics(): Map<TopicKeyword, number> {
    const scores = new Map<TopicKeyword, number>();
    const messages = this.state.recentMessages;
    messages.forEach((message, index) => {
      const weight = index === messages.length - 1 ? 3 : 1;
      for (const { key, regex } of TOPIC_PATTERNS) {
        if (regex.test(message)) {
          scores.set(key, (scores.get(key) ?? 0) + weight);
        }
      }
    });
    return scores;
  }

  private remember(text: string): string {
    this.recentlySpoken.push(text);
    if (this.recentlySpoken.length > QUIP_HISTORY_SIZE) {
      this.recentlySpoken.shift();
    }
    return text;
  }

  // Weighted random pick that avoids anything said recently.
  private pickWeighted(entries: WeightedQuip[]): string {
    // Merge duplicates: if the same line appears twice, add the weights.
    const merged = new Map<string, number>();
    for (const { text, weight } of entries) {
      if (!text || weight <= 0) continue;
      merged.set(text, (merged.get(text) ?? 0) + weight);
    }
    if (merged.size === 0) return '';

    const all = Array.from(merged.entries());

    // Preferred: skip everything said recently.
    let candidates = all.filter(([text]) => !this.recentlySpoken.includes(text));

    // Fallback 1: the pool is small, so just avoid the very last line.
    if (candidates.length === 0) {
      const last = this.recentlySpoken[this.recentlySpoken.length - 1];
      candidates = all.filter(([text]) => text !== last);
    }

    // Fallback 2: only one line exists, so say it.
    if (candidates.length === 0) candidates = all;

    const total = candidates.reduce((sum, [, weight]) => sum + weight, 0);
    let roll = this.rng() * total;
    for (const [text, weight] of candidates) {
      roll -= weight;
      if (roll <= 0) return this.remember(text);
    }
    return this.remember(candidates[candidates.length - 1][0]);
  }

  private pickNonRepeating(pool: string[]): string {
    return this.pickWeighted(pool.map((text) => ({ text, weight: 1 })));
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

  /** For when a task or tool fails. Gentle and encouraging. */
  pickComfortQuip(): string {
    return this.pickNonRepeating(COMFORT_QUIPS);
  }

  /** For when the app opens or the mascot first appears. */
  pickGreetingQuip(): string {
    const slot = getTimeSlot(this.now().getHours());
    return this.pickNonRepeating(GREETING_QUIPS[slot]);
  }

  pickContextualQuip(): string {
    const now = this.now();
    const slot = getTimeSlot(now.getHours());
    const day = now.getDay(); // 0 = Sunday ... 6 = Saturday
    const entries: WeightedQuip[] = [];

    // Base layer: always available.
    addGroup(entries, PAGE_QUIPS[this.state.page], 3);
    addGroup(entries, RANDOM_THOUGHTS, 2);

    // Topic layer: what the user has been talking about lately.
    for (const [topic, score] of Array.from(this.scoreTopics().entries())) {
      addGroup(entries, KEYWORD_QUIPS[topic], Math.min(score * 1.5, MAX_TOPIC_WEIGHT));
    }

    // File layer: the most recently touched file type.
    const ext = this.state.recentExtensions[0];
    if (ext && EXTENSION_QUIPS[ext]) {
      addGroup(entries, EXTENSION_QUIPS[ext], 2);
    }

    // Clock layer: time of day and day of week.
    addGroup(entries, TIME_QUIPS[slot], slot === 'lateNight' ? 3 : 1.2);
    if (day === 1) addGroup(entries, MONDAY_QUIPS, 1);
    if (day === 5) addGroup(entries, FRIDAY_QUIPS, 1.5);
    if (day === 0 || day === 6) addGroup(entries, WEEKEND_QUIPS, 1.5);

    // Session layer: long chats get stretch reminders.
    if (this.state.messageCountInSession >= LONG_SESSION_THRESHOLD) {
      addGroup(entries, LONG_SESSION_QUIPS, 2);
    }

    // Workspace layer: occasional shout-out to the open folder.
    if (this.state.workspaceName) {
      addGroup(entries, workspaceQuips(this.state.workspaceName), 1);
    }

    return this.pickWeighted(entries);
  }
}

export const mascotContext = new MascotContextStore();