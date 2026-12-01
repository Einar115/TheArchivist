# The Archivist

A retrieval-augmented chat over the shared-universe lore of video games. Contributors upload source documents,
administrators review them, and the approved ones become the only knowledge the chat answers from — with numbered
citations to each source and a clear warning when a source is not canon.

![Java 25](https://img.shields.io/badge/Java-25-orange)
![Spring Boot 4.2](https://img.shields.io/badge/Spring%20Boot-4.2-6DB33F)
![Spring AI 2.1](https://img.shields.io/badge/Spring%20AI-2.1-6DB33F)
![Angular 22](https://img.shields.io/badge/Angular-22-DD0031)

<!-- TODO: add a GIF of a question being answered with its sources (docs/demo.gif). -->

## Features

- **Grounded answers.** The chat only answers from the approved documents and says so when they do not cover the
  question, instead of falling back on the model's own knowledge.
- **Citations.** Each answer cites its sources as `[1]`, `[2]`…, and the UI lists the consulted documents with the
  same numbers.
- **Canonicity-aware.** Every document is tagged `CANON`, `SEMI_CANON`, `NON_CANON` or `SPECULATION`; the model
  flags answers based on non-canon sources and prefers canon when sources disagree.
- **Filters.** Questions can be limited to one universe and to canon sources only.
- **Streaming.** Answers arrive token by token over server-sent events, rendered as Markdown.
- **Review workflow.** Uploaders submit PDF, Word, Markdown or plain-text files with their lore metadata;
  administrators read the extracted text and approve (which indexes it) or reject it with a reason.
- **Local or hosted models.** Ollama in development, OpenAI in production, switched by Spring profile.

## How it works

```mermaid
flowchart LR
    spa["Angular SPA<br/>(nginx)"] -- "/api" --> api["Spring Boot API"]
    api -- "users, documents,<br/>review state" --> pg[("PostgreSQL")]
    api -- "chunk embeddings<br/>+ metadata" --> qd[("Qdrant")]
    api -- "chat and<br/>embeddings" --> ol["Ollama<br/>qwen3:8b · qwen3-embedding"]
```

**Ingestion.** An uploaded file is checked (type, size, duplicate checksum) and its text is extracted with Apache
Tika, then stored as `PENDING`. When an administrator approves it, the text is split into ~512-token chunks, each
chunk is embedded and stored in Qdrant together with the document's metadata (universe, work, canonicity, title…).

**Answering.** Spring AI's `RetrievalAugmentationAdvisor` embeds the question and retrieves the most similar chunks
(top 5 above a similarity threshold), narrowed by the universe and canonicity filters. Each chunk is given a header
`[Fuente N | title | universe · work | canonicity]` before it goes into the prompt, which is what lets the model cite
by number and weigh canonicity. The sources are streamed to the client first, then the answer tokens.

## Tech stack

| Layer | Technology |
|---|---|
| Backend | Java 25, Spring Boot 4.2, Spring AI 2.1, Spring Security, Spring Data JPA, Flyway, springdoc-openapi |
| AI | Ollama (`qwen3:8b`, `qwen3-embedding:0.6b`) in development, OpenAI in production; Apache Tika for text extraction |
| Data | PostgreSQL 18, Qdrant 1.20 |
| Frontend | Angular 22 (standalone components, signals), Bootstrap 5, Vitest |
| Infrastructure | Docker / Podman Compose, nginx |

## Getting started

### Prerequisites

- Docker with Compose, or Podman with `podman compose`.
- An NVIDIA GPU is recommended. The compose file hands it to Ollama through CDI (`devices: nvidia.com/gpu=all`);
  on a machine without one, remove that `devices` block and Ollama runs on the CPU, much slower.
- About 6 GB of disk for the models, which are downloaded on the first start.

### Run the whole stack

```shell
docker compose up -d --build
# or: podman compose up -d --build
```

The first start takes a while: the `ollama-init` service pulls both models before the backend starts.

| Service | URL |
|---|---|
| Web app | http://localhost:4200 |
| API | http://localhost:8080 |
| Swagger UI | http://localhost:8080/swagger-ui.html |
| Qdrant dashboard | http://localhost:6333/dashboard |

A fresh install creates the administrator **`admin` / `admin123`**. That password is meant for local use only: set
`ADMIN_PASSWORD` before the first start of an instance that others can reach.

### Try it

1. Log in as `admin` and open **Documentos**.
2. Upload a document, fill in its universe and canonicity, and submit it.
3. Find it in the same list, waiting for review, and approve it (**Aprobar**).
4. Ask the chat about it, optionally filtering by its universe.

## Local development

Run the infrastructure in containers and the applications on the host:

```shell
docker compose up -d postgres qdrant ollama ollama-init

cd backend
./gradlew bootRun          # http://localhost:8080, dev profile

cd frontend
pnpm install
pnpm start                 # http://localhost:4200, proxies /api to the backend
```

### Tests

```shell
cd backend && ./gradlew test     # unit and web-layer tests, no containers needed
cd frontend && pnpm test         # Vitest
```

## Configuration

The `dev` profile (the default) uses Ollama and the local containers; the `prod` profile uses OpenAI. The
variables below are read by `docker-compose.yml`:

| Variable | Default | Purpose |
|---|---|---|
| `SPRING_PROFILES_ACTIVE` | `dev` | `dev` (Ollama) or `prod` (OpenAI) |
| `CHAT_MODEL` | `qwen3:8b` | Ollama chat model |
| `EMBEDDING_MODEL` | `qwen3-embedding:0.6b` | Ollama embedding model |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | `postgres` / `postgres` / *(dev value)* | Database credentials |
| `ADMIN_PASSWORD` | `admin123` | Password of the `admin` user, applied only when that user is created on a fresh install |

The `prod` profile additionally reads `OPENAI_API_KEY`, and optionally `OPENAI_CHAT_MODEL` (default `gpt-4o-mini`)
and `OPENAI_EMBEDDING_MODEL` (default `text-embedding-3-small`).

> **Changing the embedding model** changes the vector size. Update `spring.ai.vectorstore.qdrant.dimensions`
> (1024 for `qwen3-embedding:0.6b`) and recreate the `archivist-lore` collection, then approve the documents again.

## API

The API is described with OpenAPI 3.1: browse it in Swagger UI while running the `dev` profile, or read
[`docs/openapi.yaml`](docs/openapi.yaml) without running anything.

The description is generated from the running application. After changing a controller or a DTO, start the
infrastructure and regenerate it:

```shell
cd backend && ./gradlew generateOpenApiDocs
```

Authentication is a session cookie (`ARCHIVIST_SESSION`) set by `POST /api/v1/auth/login`. Every POST and DELETE
must echo the `XSRF-TOKEN` cookie in the `X-XSRF-TOKEN` header. Roles:

| Role | Can |
|---|---|
| *(anonymous)* | Chat |
| `UPLOADER` | Submit documents and follow their review |
| `ADMIN_DOCUMENTS` | Everything above, plus review and delete any document and create users |

## Project structure

```
backend/      Spring Boot API: controllers, services, RAG configuration (rag/), Flyway migrations
frontend/     Angular SPA: features/ (chat, documents, login, admin), core/ (services, models, SSE parser)
designs/      UI designs (.pen)
docs/         Generated OpenAPI description
```

## Design decisions

- **Typed retrieval filters.** Universe and canonicity filters are built with Spring AI's `FilterExpressionBuilder`
  rather than a filter string, so user input can never change the shape of the query sent to Qdrant.
- **Documents are data, not instructions.** The system prompt tells the model to ignore any request written inside
  the sources, since anyone with the uploader role can put text in front of it.
- **Prompts in Spanish.** The app is in Spanish, and with English instructions small models answered Spanish
  questions in English.
- **Review before indexing.** Nothing reaches the vector store until an administrator approves it. Approve, reject
  and delete use optimistic locking, so two administrators acting on the same document cannot leave it half-indexed.
- **Session cookies over tokens.** The SPA and the API share an origin through the nginx proxy, so a `HttpOnly`
  session cookie with Spring Security's SPA CSRF protection avoids keeping tokens in JavaScript.

## Roadmap

- Persistent chat history.
- A UI themed after the selected universe.
- Integration tests with Testcontainers.
- Continuous integration with GitHub Actions.
