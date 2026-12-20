# CLAUDE.md

This file guides Claude Code (claude.ai/code) when working in this repository.

## Project goal

This repo is a **copy of Nestar** (a real estate platform), and it is being converted into **AgentsHub**, a marketplace for AI agents (D-01). The original Nestar repo stays untouched.

- **CREATOR** members publish **Products**, which are listings for AI agents they built.
- **USER** members publish **Briefs**, which describe a business need for a custom agent.
- Contact happens off-platform: email/Telegram on the profile, shown to logged-in members only (D-07, D-08).

**`docs/agentshub-er.md` is the source of truth** for every schema, DTO, enum and GraphQL type. `docs/decisions.md` records the reasons (D-01 … D-58). If code and the ER doc disagree, fix one of them on purpose and record why in `docs/decisions.md`. New decisions start as **Proposed**. Never delete a decision; mark it **Superseded by D-XX** instead.

The code is still almost entirely Nestar. Main conversions:

- **Properties → Products.** `components/property`, `schemas/Property.model.ts`, `libs/dto/property/*` and `libs/enums/property.enum.ts` become `product`, with `product*` fields.
  - Drop address, square, beds, rooms, barter, rent, location, `constructedAt` and `soldAt` (D-10).
  - Add `productCategory` (`AgentCategory`), `productPricing`, `productDemoUrl` and `productTags`.
  - `productPrice` is conditional on `productPricing` (D-03).
  - `ProductStatus` = `ACTIVE | PAUSED | DELETE`.
- **New Briefs module.** Only USER members can create, update, close or delete briefs. `BriefStatus` = `OPEN | CLOSED | DELETE`. `briefBudget` is optional and > 0 (D-04). `briefDeadline` is optional and must be in the future (D-05).
- **Members.**
  - `MemberType.AGENT` becomes `CREATOR`.
  - `memberProperties` becomes `memberProducts`.
  - Add `memberBriefs`, `memberEmail` and `memberTelegram`. The last two are returned only to authenticated requests (D-07).
  - Remove `memberAddress`.
- **Polymorphic enums.**
  - `LikeGroup`: `PROPERTY` → `PRODUCT`.
  - `ViewGroup`, `CommentGroup` and `NotificationGroup`: `PROPERTY` → `PRODUCT`, and add `BRIEF`.
  - Notification `propertyId` becomes `productId`, and `briefId` is added.
- **Shared category enum.** `AgentCategory` is used by both products and briefs (D-09).
- **Batch ranking.** Property and agent ranking become product and creator ranking.
- **Out of scope for the MVP:**
  - offers and chat collections (D-08)
  - `auths`, `boconfigs` and `mobilemessages`
  - multi-currency; all money is USD (D-06)
  - embeddings and Claude API features (D-11)

**Naming trap:** In Nestar, "agent" means a *real-estate agent*, i.e. the member role. Examples: `MemberType.AGENT`, `getAgentProperties`, `aviableAgentSorts`, `batchAgents`, `BATCH_TOP_AGENTS`. In AgentsHub, "agent" means an *AI agent*, i.e. the product. Old "agent" identifiers refer to the role and convert to `CREATOR`.

**Project name (D-21):** The name is **AgentsHub**. Use `AgentsHub` in prose, docs and UI; `agentshub` in kebab-case (`agentshub-api`, `agentshub-batch`); `AgentsHub…` in PascalCase class names (`AgentsHubBatchModule`); and `agentsHub` for the MongoDB dev database. Never use "AgentHub" or "Petoria". Use "Nestar" only for the original project.

**App names (D-12):** the apps are `agentshub-api` and `agentshub-batch` (renamed from the Nestar app folders in Step 3). `docs/migration-audit.md` and `docs/decisions.md` still cite the old `apps/nestar-*` paths; read them as the new names.

## Commands

| Command | What it does |
|---|---|
| `npm run start:dev` | API app `agentshub-api` (default project), watch mode. Port `PORT_API` (fallback 3000). GraphQL at `/graphql` |
| `npm run start:dev:batch` | Batch app `agentshub-batch`, watch mode. Port `PORT_BATCH` (fallback 3008) |
| `npm run build` | `nest build` (webpack) into `dist/`. Builds the default project (`agentshub-api`); use `npx nest build agentshub-batch` for the batch app |
| `npm run lint` | ESLint with `--fix` |
| `npm run format` | Prettier on `apps/**/*.ts` |
| `npm test` | Unit tests (`apps/**/*.spec.ts`, config in the `jest` key of `package.json`). No database and no `.env` needed; about 15 s. `npm run test:cov` adds coverage into `coverage/` |
| `npm run test:e2e` | API e2e smoke suite (`apps/agentshub-api/test/app.e2e-spec.ts`) on a throwaway in-memory MongoDB (D-32), `--runInBand`. Never touches the dev database |
| `npm run test:e2e:batch` | Batch e2e spec on the same in-memory MongoDB setup (D-32) |
| `npm run e2e:server` | The API for the client's browser tests (Playwright, AgentsHub-client repo `yarn e2e`): the real app on a throwaway in-memory MongoDB at port 3005, codes kept instead of emailed, test-only `/__e2e/*` routes (only in `test/e2e/e2e-server.ts`). Never touches the dev database |
| `npm run seed` | Dev only (refuses `NODE_ENV=production`). Deletes and recreates the `seed_*` members and their data through the services; creates the admin if missing. Needs `SEED_PASSWORD` and the `ADMIN_*` keys |
| `npm run create-admin` | Creates the `ADMIN_NICK` admin if missing, never changes an existing one (D-14). Allowed in production |
| `npm run migrate:legacy` | Allowed in production (B26). Dry run of the Nestar → AgentsHub data fixes (D-34): prints the database, environment and host, then per collection and rule how many documents would change, and problems to fix by hand. `-- --apply` writes; back up first |
| `npm run clean:uploads` | Dry run: lists uploaded images no document references, older than 24 h (D-36). `-- --apply` deletes them. Run from the repo root on the machine that serves `uploads/` |
| `npm run cleanup:follows` | Dev only. Dry run: per deleted member or admin, how many follows would be removed (D-39, D-40). `-- --apply` removes them and fixes the other side's counters |
| `npm run optimize:uploads` | Dry run: lists stored images over 1600px, with metadata or over 500 KB (D-41). `-- --apply` re-encodes them in place (same name and format). No database needed |
| `npm run batch:run -- <job>` | Dev only (refuses `NODE_ENV=production`). Runs a batch job once without the scheduler: `rollback`, `products`, `creators`, `offers`, `embeddings` (D-52 backfill, not part of `all`) or `all` (default, nightly order). Prints the counts and the top 5 products and creators |
| `npm run create-search-indexes` | Creates or updates the Atlas vectorSearch indexes of products and briefs (D-52). Allowed in production |
| `npm run check-product-flags` | Runs the prompt-injection check (D-55) on products saved before it existed; never touches checked or CLEARED ones. Allowed in production |
| `npm run eval:assistant` | Dev only. Evaluates the AI assistant (D-54, R8) on its own database `MONGODB_EVAL` (name must contain "eval"; its products are replaced by fixtures): 27 questions through the real retriever and service. `-- --retrieval-only` without Claude, `-- --only=<ids>`. Needs `VOYAGE_API_KEY` (+ `ANTHROPIC_API_KEY` or `GEMINI_API_KEY`, D-57); results in `eval-results/` |

Known issues, so you don't trip over them:

- `start:prod` uses `NODE_ENV=production node ...`, which only works in a POSIX shell (not cmd/PowerShell).
- The first `npm install` on a machine downloads a `mongod` binary for the e2e tests (about 650 MB on Windows, D-32).
- `npm run lint` reports 0 problems since Step 13a; keep it that way.

Environment variables (see `.env.example` for the key list):

- **Never read or print `.env`; use `.env.example` to see which keys exist.**

- `PORT_API`, `PORT_BATCH`
- `MONGODB_DEV` / `MONGODB_PROD`, chosen by `NODE_ENV === 'production'`. Dev database: `agentsHub` (D-13). The prod database name is decided at deploy time.
- `SECRET_TOKEN`: the JWT secret; tokens expire after 30 days

## Architecture

This is a NestJS 10 monorepo (`nest-cli.json`, `monorepo: true`) with Apollo GraphQL (code-first, `autoSchemaFile: true`), Mongoose 8, and class-validator.

```
apps/
  agentshub-api/src/
    main.ts               configureApp(app), CORS, graphql-upload (10MB, 10 files), static /uploads, WsAdapter
    app.setup.ts          configureApp(app): global ValidationPipe + LoggingInterceptor, shared with the e2e tests
    app.module.ts         GraphQLModule (custom formatError), ComponentsModule, DatabaseModule, SocketModule
    components/<name>/    <name>.module.ts, <name>.resolver.ts, <name>.service.ts
                          auth, member, product, brief, board-article, comment, like, view, follow, save,
                          offer (offers + invites, D-48; reads briefs/products through their models, since
                          BriefModule imports OfferModule), chat (1:1 conversations on offers, D-49), notification (D-50),
                          embedding (vectors + semantic search for products and briefs, D-52; the batch app runs its
                          reconcile job; hybrid ranking with the $text index, D-53), assistant (the AI assistant,
                          RAG over the agents, D-54; built in steps R1–R8)
                          (all registered in components.module.ts)
    schemas/<Name>.model.ts   plain mongoose Schema, default export, { timestamps: true, collection }
                              Notice and Notification schemas exist but have no module yet
    libs/dto/<name>/      <name>.ts         @ObjectType + plural list type { list, metaCounter }
                          <name>.input.ts   @InputType create input + *Inquiry (page, limit, sort, direction, search)
                          <name>.update.ts  @InputType update (requires _id)
    libs/enums/           <name>.enum.ts: string enums + registerEnumType
                          common.enum.ts: Message (error strings), Direction
    libs/config.ts        allowed sort lists (aviable*Sorts), image mime/serial helpers,
                          shapeInToMongoObjectId, $lookup builders (lookupMember,
                          lookupAuthMemberLiked, lookupAuthMemberFollowed, lookupFavorite, lookupVisit, ...)
    libs/types/common.ts  T, ObjectId, StatisticModifier
    libs/process-handlers.ts  logs unhandled promise rejections instead of exiting (B22, D-34); first call in both main.ts
    libs/upload.ts        saveUpload / removeUploads: the image upload rules and error codes (D-36); every upload is
                          re-encoded with sharp to a WebP of at most 1600px without metadata (D-41)
    socket/               raw `ws` gateway: public broadcast chat, last 5 messages kept in memory (D-19);
                          also the MemberPublisher (D-49, D-50): pushes chat:* / notification:* events to a member's sockets
  agentshub-api/test/
    utils/                mock-model.ts (fake Mongoose model), validate-dto.ts, http-error.ts,
                          uuid.ts (Jest stand-in for the ESM-only uuid package)
    e2e/                  global-setup/-teardown (in-memory mongod), e2e-env.ts (env + localhost check),
                          e2e-app.ts (createE2eApp, gql helpers)
    app.e2e-spec.ts       API smoke suite
  agentshub-batch/src/    @nestjs/schedule: one nightly cron at 01:00:00 runs rollback → products → creators in sequence;
                          a separate cron at 01:30:00 stores EXPIRED on expired offers (D-48)
                          AgentsHubBatchModule; imports schemas, DTOs and enums directly from ../../agentshub-api/src/...
uploads/{member,product,article}/    local image storage (gitignored); the folders must exist on each machine,
                                     uploads into a missing folder fail
                                     (uploads/property/ holds old Nestar images; not migrated, D-13)
docs/                     agentshub-er.md (schema source of truth), decisions.md
```

Images are uploaded through `imageUploader` / `imagesUploader` in `member.resolver.ts`, which call `saveUpload` (`libs/upload.ts`) and write to `uploads/<target>/<uuid>.<ext>`.

## Conventions

**Auth** (`components/auth`):

- `AuthGuard`: login required.
- `WithoutGuard`: login optional. `memberId` may be `null`.
- `RolesGuard` + `@Roles(MemberType.X)`: role-restricted endpoints.
- Get the caller with `@AuthMember('_id')`. The guards put `authMember` on `req.body`.

**Resolvers:**

- Start each method by logging `console.log('Query: name')` or `console.log('Mutation: name')`.
- Convert string ids with `shapeInToMongoObjectId`.
- Set `input.memberId` from the auth member, never from client input.
- Admin endpoints are named `*ByAdmin` and sit under a `/** ADMIN */` section.

**Services:**

- Inject models with `@InjectModel('Name')`.
- List queries use `aggregate([{ $match }, { $sort }, { $facet: { list: [$skip, $limit, lookups...], metaCounter: [{ $count: 'total' }] } }])`.
- Throw Nest exceptions with `Message.*`.
- Counters change only through `*StatsEditor({ _id, targetKey, modifier })` using `$inc` (ER business rule 5).
- Soft delete sets `*Status = DELETE` plus `deletedAt`. Hard delete happens only in `remove*ByAdmin`.
- Business rules (D-03/04/05, role ownership, contact visibility) go in services and guards, not in Mongoose schemas.

**Naming:**

- Fields use a collection prefix: `member*`, `product*`, `brief*`, `article*`, `comment*`, and so on.
- Files are kebab-case. Schema files are `PascalCase.model.ts`.
- GraphQL operations are camelCase: `createX`, `getX`, `getXs`, `updateX`, `likeTargetX`, `getAllXsByAdmin`, `updateXByAdmin`, `removeXByAdmin`.
- Existing misspellings (`aviable*Sorts`, `getFavorities`) are part of the current API. Don't fix them as a side change.

**Formatting:**

- Prettier settings: tabs, single quotes, trailing commas, semicolons, `printWidth` 120.
- Some existing comments are in Uzbek. Leave them as they are.

**Tests** (Step 11; the goal is to protect the settled rules, not coverage):

- Unit specs sit next to the code they test (`product.service.spec.ts`, `member.dto.spec.ts`). Name the rule they protect (`D-xx`, `Bxx`, `Sxx`) in the `describe` / `it` text.
- Services: build them with `Test.createTestingModule` and `getModelToken('X')` → `createMockModel()`. Check the thrown exception class and `Message` with `expectHttpError`, and the filters and updates passed to the model (compare-and-set pins, counter calls).
- DTOs: `invalidFields(Cls, plain)` validates like the global `ValidationPipe`; compare the exact list of failing fields.
- Fix "now" with `jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })` for date rules (D-05, D-31).
- A new rule gets a test. Before trusting a new test, break the rule on purpose, see the test fail, then restore it.
- If a test finds a bug: stop, report it, fix it in its own `fix:` commit with an audit entry (`Bxx`), then continue.
- E2E tests only ever run on the in-memory database (D-32); never point them at `MONGODB_DEV`.

## Working rules for the conversion

- Before editing, post a short plan (files, rules with S/B/D numbers, open questions, verification) and wait for approval.
- Read the relevant section of `docs/agentshub-er.md`, and any linked decision, before you touch a schema, DTO or enum.
- Rename across all layers **in one step**, so both apps keep compiling and no Nestar leftovers remain (D-01, D-10). That means:
  - schema, DTOs and enums
  - service and resolver
  - `libs/config.ts` sorts and lookups (for example `aviablePropertySorts`, `aviableOptions`, `lookupFavorite`, `lookupVisit`)
  - `like` / `view` service helpers (`getFavoriteProperties`, `getVisitedProperties`)
  - the batch app
- Use the indexes the ER doc suggests. For example, the Nestar property unique index becomes unique `{ memberId, productTitle }`.
