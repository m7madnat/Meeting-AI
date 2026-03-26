# Meeting-AI
Meeting-AI is a compact Retrieval-Augmented Generation (RAG) system for meeting content (documents and audio). It combines vector search, embeddings, and LLM response generation.

![main](pic/main.png)



## ✅ Key capabilities
- Upload PDF, TXT, MP3, WAV, M4A, OGG, WebM
- Speech-to-text transcription via Groq/OpenAI whisper endpoint
- Smart splitting into meaningful text chunks
- Embeddings generation with Xenova (`all-MiniLM-L6-v2`)
- Vector database storage using Chroma
- Hybrid search (semantic + keyword)
- RAG answers via LLM (`llama-3.1-8b-instant` on Groq/OpenAI-compatible endpoint)

## Focus points requested
1. OpenAI API usage (current code uses Groq OpenAI-compatible API)
2. Good prompt engineering (system + user prompt structure)
3. Text → embeddings pipeline
4. Working RAG flow (search + AI)
5. Backend API connectivity for all steps
6. Bonus: vector database usage (Chroma) + alternatives

---

## Project structure
- `server.js`: Main backend
- `src/`: React frontend (`App.jsx`, `main.jsx`, `App.css`)
- `package.json`: scripts + dependencies
- `chroma/`: local data files for Chroma DB

---

## ⚙️ Requirements
1. Node.js v18+
2. Add `.env` file with:
   - `GROQ_API_KEY=<your-groq-api-key>`

---

## ▶️ Run
1. Install:
```bash
npm install
```
2. Start Chroma:
```bash
chroma run --host localhost --port 8000
```
3. Start backend + frontend:
```bash
npm run dev
```
4. Open frontend (default Vite): `http://localhost:5173`

---

## RAG system
1. Ingestion: upload → transcription (if needed) → chunk → embed → vector store
2. Retrieval: question embed → Chroma query → keyword boost
3. Generation: feed chunks into LLM prompt → AI answer

---

##  Prompt engineering
- `buildSystemPrompt()` sets rules (use only context, concise, bullet points, etc.)
- `buildUserPrompt()` injects meeting context + question or required summary format
- For best output:
  - specify tasks clearly
  - limit token budget
  - mention "if missing, say I couldn't find"

---

## Embeddings + vector workflow
1. `splitTextSmart()` segments by paragraphs & sentences with overlap and chunk size
2. `embedder` from `@xenova/transformers` returns `all-MiniLM-L6-v2` embeddings
3. Store embeddings in Chroma with metadata:
   - `meetingName`, `chunkIndex`, `sourceType`, etc.
4. `hybridSearch()` queries semantic similarity and boosts relevant keywords

---

## Vector DB
- Current: `Chroma` (local HTTP service)
---

![main_2](pic/main_2.png)