<h1 align="center">
  <img src="public/readme-wordmark.png" alt="Reverie" width="320" />
</h1>

<p align="center">
  <strong>Live the story. Write the book.</strong><br />
  A private story world where you direct the cast, share the scene, and turn what happened into a novel.
</p>

<p align="center">
  <a href="#start-here">Start here</a> ·
  <a href="#live-inside-the-story">The story world</a> ·
  <a href="#novel-studio">Novel Studio</a> ·
  <a href="#privacy-and-models">Privacy and models</a>
</p>

---

Reverie is an AI novel writing platform with a story world at its center. Spend time with characters who remember, change their minds, and carry the consequences of earlier scenes. Direct a one-on-one exchange or an entire ensemble. When the story has somewhere to go, open **Novel Studio** and shape those lived moments into a book.

The conversation is the raw material. You decide the premise, voice, structure, edits, and final manuscript.

## Start here

**Requirements:** Node.js 20+ and a text-model API key. Novel Studio's AI tools require an OpenRouter key and a model available through OpenRouter.

On Windows, double-click **`Start.bat`**. The web app opens at [localhost:5173](http://localhost:5173), or the next free port.

On any OS:

```bash
npm install
npm run dev
```

The API starts on port 6969 and the web app on port 5173, using the next free port when needed. For a production build:

```bash
npm run build
npm start
```

In the app, add a model in **API**, start a scene with a character or group, then open **Novel Studio** from the sidebar or the conversation header.

## Live inside the story

- **Direct the cast.** Speak as yourself, play a character, hand a turn to the narrator, or let the Director choose who should answer.
- **Build an ensemble.** Group scenes give several characters room to act, disagree, and remember their own parts of the story.
- **Keep continuity.** Character Brain tracks memory, relationships, beliefs, and learned skills. Timeline forks let you explore a different choice without losing the path you took.
- **Take out your phone.** Open the phone from the conversation header to text the cast, send photos, and post on Gram. No image API is needed: describe a photo and the text model writes it out in full, and everyone reacts to what it shows. Each conversation has its own contacts and account. Replies arrive over time, and characters learn only about phone activity they could have seen. Phone settings control story awareness, proactive texts, and the camera.
- **Ask Reverie Assistant.** The button in the top bar opens a helper that knows what you have open and can look through your other chats, characters, memories, lore and novels when a question needs it. It only reads. Threads are kept with the rest of your data.
- **Tag a message to change part of it.** Press Tag on a recent message, or while editing one, and say what to change. Only that part is rewritten, and you can undo it.
- **Meet people with a past.** Every card grows into a life, and that life decides how a shove, a kindness or a lie lands. Two characters with the same childhood can meet the same moment in opposite ways, and your story keeps changing them. See [The mind](MIND.md).
- **Live in a world that moves without you.** Characters have wants, secrets, and days of their own. Minor people come and go, things you did come back later, and you can let hours or weeks pass. Set a destiny and the world leans toward it, while the characters stay free to refuse. See [The living world](WORLD.md).
- **Bring your world.** Import character cards and lore, set scene guidance, and choose the writing model and presets that fit your story.

The story world is useful on its own. It also gives a novel its particular voices, decisions, places, and unresolved threads.

## Novel Studio

### From conversation to manuscript

1. Select one to five existing conversations, including solo scenes and groups. Reverie freezes private source copies for this manuscript, so later chat edits cannot silently change the book's source.
2. Set a working title, author, genre, themes, tone, point of view, tense, style direction, chapter count, and target length. An optional **separate OpenRouter writing model** can handle the novel; otherwise the current OpenRouter text model is used.
3. Read the source in bounded message batches. A rolling continuity file records cast, events, decisions, and open threads. The entire transcript never needs to fit in one model request.
4. Build the outline in chapter groups. The planner keeps a whole-book synopsis and the existing outline in view while it plans the next group.
5. Write one segment, one chapter, or continue through the book. Each step uses source notes, the chapter plan, recent chapter summaries, and the running novel canon. Progress is saved between steps, and a long run can be stopped after the current step.

Novel Studio supports **1–40 chapters** and **500–5,000 target words per chapter**. The model can miss details or produce weak prose; the manuscript stays editable throughout.

### Write and revise

The writing desk lets you edit the chapter directly. Select a passage and ask the line editor for a revision; the proposed text stays separate until you accept it. Proofreading works in passages and suggests specific corrections you can apply individually. Your edits feed the continuity summary used by later chapters.

The prose guidance favors concrete scenes, distinct voices, varied rhythm, and causal detail. It asks the model to avoid formulaic phrasing and em dashes. No detector score or claim of human authorship is promised; the author's review is part of making the book.

### Design and export

Choose one of three original cover treatments or upload a PNG/JPEG cover. Set the body font family, page size, type size, line height, margins, paragraph treatment, and chapter-title alignment. The document editor supports headings, emphasis, lists, quotations, alignment, and manual revision.

Export the current manuscript as **EPUB**, **PDF**, or **DOCX**. EPUB and DOCX retain the supported document formatting; PDF carries the chapter structure, page settings, and text. Save document edits before exporting.

## Privacy and models

Reverie runs locally and keeps your conversations, imported content, manuscripts, source snapshots, covers, and API keys under **`data/`**. That directory is ignored by Git and hidden from coding agents. An optional vault can encrypt local files. No account or hosted Reverie library is required.

Novel Studio sends only the bounded material needed for each AI step to your chosen **OpenRouter** model. All OpenRouter provider requests pass through `zdrFetch`, which forces `provider: { zdr: true, data_collection: "deny" }`; requests fail when a compliant route is unavailable. Cover templates and file exports are made locally. The app also supports other model providers for story conversations, but the novel agent uses OpenRouter only.

The repository ships app code and first-run starter content from **`server/defaults/`**. Personal imports stay under **`data/`** and never become package defaults. See [AGENTS.md](AGENTS.md) for the package/privacy boundary.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start API and web development servers |
| `npm run build` | Typecheck and build the web app |
| `npm start` | Serve the built app and API |
| `npm test` | Run engine, privacy, and novel tests |

The UI is React, TypeScript, and Vite; the local API is Express. Story and novel data live on disk rather than in a hosted account. For deeper implementation notes, see [Memory](MEMORY.md), [Memory and learning](MEMORY-LEARNING.md), and [Jev](JEV.md).

Reverie was inspired by [SillyTavern](https://github.com/SillyTavern/SillyTavern) and built as its own story and writing experience.
