/** Typefaces offered for story text. Readers differ in which one they read fastest, so there is a choice. */
export const STORY_FONTS = [
  { id: 'geist', label: 'Clean', family: '', hint: 'Geist, the same letters as the rest of the app.' },
  { id: 'atkinson', label: 'Clear', family: "'Atkinson Hyperlegible Next', var(--font)", hint: 'Atkinson Hyperlegible, drawn so similar letters are hard to confuse.' },
  { id: 'literata', label: 'Book', family: "'Literata', var(--font)", hint: 'Literata, made for reading books on screens.' },
] as const;

export type StoryFont = (typeof STORY_FONTS)[number]['id'];

/** CSS family for a saved choice; empty means the app's own font. */
export const storyFontFamily = (id: StoryFont | undefined): string =>
  STORY_FONTS.find((f) => f.id === id)?.family ?? '';

export const STORY_SIZES = [15, 16, 17, 18];
