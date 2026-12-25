/** Story time. Kept as minutes since day 1, 00:00, and never tied to the real clock. */
export const DAY = 24 * 60;

const PARTS: [number, string][] = [
  [5 * 60, 'the middle of the night'], [8 * 60, 'early morning'], [12 * 60, 'morning'], [14 * 60, 'midday'],
  [17 * 60, 'afternoon'], [21 * 60, 'evening'], [DAY, 'night'],
];

export const dayOf = (clock: number) => Math.floor(clock / DAY) + 1;

export function partOfDay(clock: number): string {
  const m = ((clock % DAY) + DAY) % DAY;
  return PARTS.find(([until]) => m < until)![1];
}

export const describeWhen = (clock: number) => `Day ${dayOf(clock)}, ${partOfDay(clock)}`;

export function clockTime(clock: number): string {
  const m = ((Math.round(clock) % DAY) + DAY) % DAY;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** "earlier today", "yesterday", "4 days ago": how a person would place it. */
export function ago(at: number, now: number): string {
  const mins = now - at;
  if (mins < 20) return 'just now';
  const days = dayOf(now) - dayOf(at);
  if (days <= 0) return mins < 120 ? 'within the hour' : 'earlier today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return days < 700 ? `${Math.round(days / 30)} months ago` : `${Math.round(days / 365)} years ago`;
}

export type SkipSpan = 'while' | 'tonight' | 'tomorrow' | 'days' | 'weeks';

/** Minutes a "let time pass" choice covers from here. */
export function skipMinutes(clock: number, span: SkipSpan): number {
  const m = clock % DAY;
  const until = (target: number) => (target - m + DAY) % DAY || DAY;
  switch (span) {
    case 'while': return 120;
    case 'tonight': return until(20 * 60);
    // After midnight, "tomorrow morning" is the coming one.
    case 'tomorrow': return until(8 * 60 + 30);
    case 'days': return 3 * DAY + until(10 * 60) % DAY;
    case 'weeks': return 14 * DAY + until(10 * 60) % DAY;
  }
}

/** Cheap local sign that the story itself just jumped, so the world should catch up now. */
const JUMP = /\b(?:next (?:morning|day|evening|night|week|month)|(?:hours?|days?|weeks?|months?) (?:later|pass(?:es|ed)?)|the following (?:day|morning|week)|by (?:morning|nightfall|evening|dawn)|wakes? up|woke up|time skip|that (?:night|evening)|meanwhile)\b/i;
export const mentionsTimeJump = (text: string) => JUMP.test(text);

const COUNT: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, 'a couple of': 2, three: 3, 'a few': 4, four: 4, several: 5, five: 5, six: 6, some: 4 };
const SPAN = { day: 1, night: 1, week: 7, month: 30, year: 365 } as const;
/** Roughly how many nights the narration says have gone by, 0 when none. What people say about next week is only talk. */
export function nightsIn(line: string): number {
  const text = line.replace(/"[^"]*(?:"|$)|“[^”]*(?:”|$)/g, ' ');
  if (!JUMP.test(text) && !/\b(?:year|day|night|week|month)s? later\b/i.test(text)) return 0;
  const m = text.match(/\b(an?|one|two|a couple of|three|a few|four|several|five|six|some|\d{1,3}) (day|night|week|month|year)s? (?:later|pass(?:es|ed)?)\b/i);
  if (m) return Math.min(365, (COUNT[m[1].toLowerCase()] ?? Number(m[1])) * SPAN[m[2].toLowerCase() as keyof typeof SPAN]);
  if (/\bnext week\b|\bfollowing week\b/i.test(text)) return 7;
  if (/\bnext month\b/i.test(text)) return 30;
  return /\bhours? (?:later|pass)|\bmeanwhile\b/i.test(text) ? 0.3 : 1;
}
