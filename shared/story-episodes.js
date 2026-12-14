// The Instagram story series that introduces Jobadabra to somebody who has never heard of it (owner, 15 Dec 2026: "let's start presenting the app, story by story, day by day"): one story a day, one idea each, in this order.
// A story is a short video cut from the site's own real-app clips (website/public/media, the made-up nurse of ops/media/personas, re-recorded daily by tools/media.sh) under a headline, or a still when no clip shows the idea.
// `head`: *words* between stars are the accent. `cuts`: [clip file, from second, to second, step]; `steps` names the parts of a story with more than one cut. `cards`: a still's rows.
// Every fact here is one the website states (website/public/index.html). The files people see are committed in website/public/stories/ exactly as the owner approved them; tools/stories.mjs makes them.
// Invariants: a new weekly batch is added at the end and an old episode never moves or goes (its number is its file's name, and Admin's history reads its words here); each batch counts its own "n / N". Guard: test/unit/shared/story-episodes.test.js.
const BATCHES = [[   // each week's stories, oldest first
  {slug: 'what-it-is', tone: 'yellow', tag: 'What it is', head: 'Job hunting is a second job. *Hand it over.*',
    sub: 'Jobadabra is a desktop app that finds jobs that fit you and fills in the applications.',
    steps: ['Finds', 'Scores', 'Fills', 'Tracks'],
    cuts: [['hero-1080', 8.9, 11.9, 0], ['hero-1080', 19.2, 22.2, 1], ['hero-fill-1080', 6.6, 9.6, 2], ['hero-track-1080', 8.2, 11.2, 3]]},
  {slug: 'start', tone: 'dark', tag: 'How to start', head: 'It starts with *your CV.*',
    sub: 'Download the app and add your CV. It proposes the roles, places and pay to look for. You confirm.',
    cuts: [['hero-onboarding-1080', 4, 19.5]], speed: 1.15},
  {slug: 'find', tone: 'yellow', tag: 'Find', head: 'It reads the job sites *so you don’t.*',
    sub: 'Every few hours it checks employers’ own job pages and job boards for you.',
    cuts: [['hero-1080', 3.2, 16.4]]},
  {slug: 'score', tone: 'dark', tag: 'Score', head: 'Every job gets a score. *And a reason.*',
    sub: 'Each job is scored out of 100 against your CV, so the best matches come first.',
    cuts: [['hero-1080', 14.2, 24.4]]},
  {slug: 'write', tone: 'yellow', tag: 'Write', head: 'A CV and a letter *for each job.*',
    sub: 'Written from your own facts, nothing made up. You read them before anything is sent.',
    job: {score: 90, title: 'Registered Nurse, Cardiac Care Unit', place: 'Institut Cardio Rhône · Lyon'},
    cards: [['CV', 'Tailored to this job'], ['Cover letter', 'Written in your voice'], ['“Why us?”', 'Answered from your facts']]},
  {slug: 'fill', tone: 'dark', tag: 'Apply', head: 'It fills the form. *You press Submit.*',
    sub: 'The browser extension types your details into the employer’s form. You check it and send it yourself.',
    cuts: [['hero-fill-1080', 0.6, 11.2]]},
  {slug: 'track', tone: 'yellow', tag: 'Track', head: 'No reply *gets lost.*',
    sub: 'It spots the invitation in your inbox and puts the interview next to the right job.',
    cuts: [['hero-track-1080', 0, 13]]},
]];

/** Every episode in the order it goes out, with its place in its batch (`number` of `of`), its file's name and whether it is a video or a picture. */
export const SERIES = BATCHES.flatMap(batch => batch.map((episode, at) => ({...episode, number: at + 1, of: batch.length})))
  .map((episode, at) => ({...episode, file: `${String(at + 1).padStart(2, '0')}-${episode.slug}`, video: Boolean(episode.cuts)}));
export const STORIES = '/stories/';
/** The public address (a path) of what goes on Instagram, and of the still that stands for it. */
export const mediaPath = episode => `${STORIES}${episode.file}.${episode.video ? 'mp4' : 'jpg'}`;
export const posterPath = episode => `${STORIES}${episode.file}.jpg`;
/** The headline as plain words (the list marks its accent with stars). */
export const headline = episode => episode.head.replaceAll('*', '');
