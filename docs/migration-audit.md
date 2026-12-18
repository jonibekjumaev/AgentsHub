# AgentsHub — Migration Audit (Step 2)

> Every place in the repo that depends on the Nestar Property domain, or on fields and enums that change according to `docs/agentshub-er.md`.
> Items are grouped by the migration step that should fix them. Paths are relative to the repo root; `api/` = `apps/nestar-api/src/`, `batch/` = `apps/nestar-batch/src/`. Step 3 renames these folders to `apps/agentshub-api/` and `apps/agentshub-batch/` (D-12); after that, read the old paths as the new names.
> `(bug)` = an existing defect found during the audit. Per D-20:
> - Bugs in code that survives the migration, and all security holes, are fixed in **Step 2.5** before step 3.
> - Bugs in code that a later step rewrites stay in that step, marked "fix in its own commit".
> - Every fix is its own `fix: <what>` commit and is never mixed with renames.
> `(decision)` = needs an owner decision; record it in `docs/decisions.md` as **Proposed** first.

Audit baseline: branch `modification`, commit `e994860`.

---

## Step 2.5 — Pre-migration fixes (D-20)

These fixes are made on today's Nestar code, before step 3, and they use today's names (`MemberType.AGENT`, `PropertyStatus`, the `property` upload target). The later rename steps carry them over.

- Each item lists **where**, **fix** and **verify**.
- One item = one commit, with message `fix: <what>`. Never mix in renames or migration changes.
- Run the verification before committing.
- Security holes come first.

### Security
- [x] **S1 — Admin signup and type changes (D-14)**
  - **Where:** `api/libs/dto/member/member.input.ts:23–25`; `api/libs/dto/member/member.update.ts:48–50`
  - **Fix:** make `MemberInput.memberType` required (`@IsNotEmpty()`, non-nullable `@Field`) and limit it with `@IsIn([MemberType.USER, MemberType.AGENT])`. Remove `memberType` from `MemberUpdateByAdmin`.
  - **Verify:**
    - `signup` with `memberType: ADMIN` → validation error, and no member is created
    - `signup` without `memberType` → error
    - `signup` with `USER` or `AGENT` → success
    - `updateMemberByAdmin(input: { _id, memberType: USER })` → GraphQL error "Field "memberType" is not defined", and the stored type is unchanged
  - Step 4 renames `AGENT` → `CREATOR` inside this `@IsIn` list.
- [ ] **S2 — Upload path traversal**
  - **Where:** `api/components/member/member.resolver.ts:115,124` (`imageUploader`) and `:143,156` (`imagesUploader`)
  - **Fix:** reject any `target` that isn't in a whitelist constant `['member', 'property', 'article']` (in `libs/config.ts`), using `BadRequestException`. Do this before building `uploads/${target}/...`.
  - **Verify:**
    - `imageUploader(file, target: "../../tmp")` → `BadRequest`, and no file is written outside `uploads/`
    - the same for `imagesUploader`
    - `target: "member"` → returns `uploads/member/<uuid>.<ext>`
  - Step 6 changes `property` → `product` in the whitelist.
- [ ] **S3 — Chat leaks member fields (D-19 condition 1, D-07)**
  - **Where:** `api/socket/socket.gateway.ts:15–26` (payload types), `66`, `86` (`info`), `96`, `101` (`message` and history), `72` (`getMessages`)
  - **Fix:** every `memberData` sent to clients is a public object `{ _id, memberNick, memberImage, memberType }`, or `null` for guests. Never send the token payload.
  - **Verify:** connect a guest and a logged-in member. On join, message and leave, the guest receives `memberData` with exactly those four keys: no `memberPhone`, `memberStatus`, counters, `iat` or `exp`.
- [x] **S4 — Chat: member status on connection (D-19 condition 7)**
  - **Where:** `socket.gateway.ts:44–58`; `api/socket/socket.module.ts`
  - **Fix:** after `verifyToken`, load the member from the DB by `_id`. If they're missing or not `ACTIVE`, store `null` (a read-only guest). Build S3's public object from this DB record. Give `SocketModule` access to the `Member` model.
  - **Verify:** connect with a valid token of a member whose status is `BLOCK` → the join `info` shows `memberData: null`, and their messages are refused (S5).
- [x] **S5 — Chat: only authenticated members send (D-19 condition 2)**
  - **Where:** `socket.gateway.ts:93–105`
  - **Fix:** if `clientsAuthMap.get(client)` is `null`, don't store or broadcast. Reply only to the sender with an `error` event.
  - **Verify:** a guest sends `{ "event": "message", "data": "hi" }` → the sender gets `error`, other clients receive nothing, and the history is unchanged.
- [x] **S6 — Chat: message validation (D-19 condition 3)**
  - **Where:** `socket.gateway.ts:94–96`
  - **Fix:** reject payloads that aren't strings. `trim()` the text, and reject it if empty or longer than 500 characters. Store and broadcast the trimmed text.
  - **Verify:**
    - `"   "` → `error`
    - 501 characters → `error`
    - `123` (a number) → `error`
    - `"  hi  "` → broadcast as `"hi"`
- [x] **S7 — Chat: rate limit (D-19 condition 4)**
  - **Where:** `socket.gateway.ts:93–105`
  - **Fix:** keep an in-memory `Map<memberId, lastSentAt>`. A message less than 1000 ms after the member's previous one is rejected with `error`.
  - **Verify:**
    - two messages within 1 s from the same member, even from two different sockets → the second gets `error`, and only the first is broadcast
    - a message after 1 s → accepted
- [x] **S8 — Regex injection in text search**
  - **Where:** `api/components/member/member.service.ts:129,173`; `api/components/board-article/board-article.service.ts:103`
  - **Fix:** escape the user's `text` with a shared `escapeRegex` helper (in `libs/config.ts`) before `new RegExp`.
  - **Verify:**
    - `getAgents` / `getAllMembersByAdmin` / `getBoardArticles` with `text: "("` → a normal (possibly empty) list. Today `new RegExp('(')` throws.
    - `text: "a.b"` matches only the literal `a.b`
  - Step 6 uses the same helper in `property.service.ts:158`.
- [x] **S9 — JWT payload carries the whole member (D-07)**
  - **When:** added during Step 5. It is **not** fixed in Step 2.5. It must be fixed **before D-07 exposes `memberEmail` / `memberWhatsapp`** in GraphQL, i.e. before [Step 9](#step-9--contact-visibility-d-07) starts.
  - **Where:**
    - `api/components/auth/auth.service.ts:21–31` (`createToken` copies every member key except `memberPassword`)
    - its callers `api/components/member/member.service.ts:36` (signup), `:65` (login) and `:83` (`updateMember`)
  - **Problem:** the token holds `memberPhone`, and since Step 5 also `memberEmail` / `memberWhatsapp`, plus every counter. A JWT is only base64-encoded, so anyone who sees the token can read these fields: logs, browser storage, the socket `?token=` URL (D-19). The values also go stale until the next login.
  - **Fix:** the JWT payload contains only `_id`, `memberType` and `memberNick`. It never contains contact fields, the phone, or the full member record. Everything else is loaded from the database.
    - Current readers of token fields: `RolesGuard` (`memberType`), `checkAuth` (`memberNick`), `checkAuthRoles` (whole `authMember`), and the guard/socket logs (`memberNick`). All of them fit the slim payload.
    - Any new code that needs another member field reads it from the DB.
  - **Verify:**
    - decode the `accessToken` from `signup`, `login` and `updateMember` (locally, not on a third-party site) → the claims are exactly `_id`, `memberType`, `memberNick`, `iat` and `exp`
    - `checkAuth`, `checkAuthRoles`, the `@Roles` endpoints and the socket join still work
  - Tokens issued before the fix keep the old payload until they expire (30 days). Rotate `SECRET_TOKEN` when the fix is deployed.
- [x] **S10 — `checkAuthRoles` logs the bearer token**
  - **When:** found while fixing S9.
  - **Where:**
    - `api/components/auth/decorators/authMember.decorator.ts:16` copies the raw `Authorization` header onto `authMember.authorization`
    - `api/components/member/member.resolver.ts:55` (`checkAuthRoles`) prints the whole `authMember` with `console.log`
  - **Problem:** checkAuthRoles logs the raw authorization header (bearer token) to stdout. Anyone who can read the logs can use the token until it expires (30 days).
  - **Fix:** remove it. Delete the `console.log('authMember:', …)` in `checkAuthRoles`. Nothing reads `authMember.authorization`, so also stop the decorator from copying the header onto `authMember`.
  - **Verify:**
    - call `checkAuthRoles` with a valid token → the API's stdout contains no `Bearer` string and no token
    - `checkAuth`, `checkAuthRoles` and the `@AuthMember('_id')` endpoints still work
  - **Fixed:**
    - `authMember.decorator.ts` no longer copies `request.headers.authorization` onto `authMember`. Nothing read it; the guards and `MemberContactResolver` read the header themselves to verify it.
    - `checkAuthRoles` no longer prints `authMember` (only `'Query: checkAuthRole'`).
  - **Checked:** called the `@AuthMember()` factory directly with a fake GraphQL request carrying a test bearer token:
    - `@AuthMember()` and `@AuthMember('memberNick')` still return the member and the nick;
    - the returned member and `req.body.authMember` have no `authorization` key;
    - printing the member shows no token.
  - **Log sweep:** every `console.*` and `Logger` call in `apps/` was checked for tokens, headers and whole member objects; nothing else prints a token or a header. Other findings are listed in the S10 hand-over (not fixed here).

- [x] **S11 — Password changes through member updates are stored unhashed (D-24)**
  - **When:** found after Step 6 part 11, while checking the update DTOs for `null` (B11).
  - **Where:**
    - `api/libs/dto/member/member.update.ts`: `MemberUpdate.memberPassword` and `MemberUpdateByAdmin.memberPassword`
    - `api/components/member/member.service.ts`: `updateMember` (70–85) and `updateMemberByAdmin` (196–202) pass the input to `$set` as it is. Only `signup` hashes the password (`:31`).
  - **Problem:**
    - A password set through an update is stored as **plain text**.
    - The member can't log in any more, because `login` compares with bcrypt against a value that isn't a bcrypt hash.
    - An admin can set any member's password, so the admin knows it.
    - `updateMember` changes the password without asking for the current one, so a stolen token is enough to take over the account.
  - **Fix (D-24, Proposed):**
    - remove `memberPassword` from `MemberUpdate` and `MemberUpdateByAdmin`
    - add `changePassword(currentPassword, newPassword)` for the logged-in member: verify the current password with bcrypt, validate the new one, hash it and save it
    - no admin password setting in the MVP
  - **Data:** check the dev DB for members whose `memberPassword` is not a bcrypt hash. They were set through the old update path and can't log in.
  - **Verify:** see the S11 plan; at minimum:
    - `updateMember` / `updateMemberByAdmin` with `memberPassword` → GraphQL validation error (unknown field)
    - `changePassword` with a wrong current password → error, and the old password still works
    - `changePassword` with the right one → the new password logs in, the old one doesn't, and the DB holds a bcrypt hash
  - **Fixed** (commit `551583b`, together with S14):
    - `memberPassword` removed from `MemberUpdate` and `MemberUpdateByAdmin`.
    - New `changePassword(input: ChangePasswordInput): Boolean!` (`AuthGuard`) → `MemberService.changePassword`. It:
      1. rejects the same password (`SAME_PASSWORD`);
      2. treats a member who isn't `ACTIVE` as not logged in (`NOT_AUTHENTICATED`);
      3. verifies the current password with bcrypt (`WRONG_PASSWORD`);
      4. hashes the new one and saves it with the `ACTIVE` filter.
    - The 5–12 length rule is kept until S13.
  - **Checked:**
    - 9 direct cases with real bcrypt;
    - live introspection: `changePassword` exists, and the update inputs have no `memberPassword`;
    - your Postman smoke tests (wrong, same and correct current password, `BLOCK` member, admin update with `memberPassword`).
- [x] **S12 — Passwords can appear in the request log**
  - **When:** found while planning S11.
  - **Where:** `api/libs/interceptor/logging.interceptor.ts` logs the first 75 characters of every GraphQL request body (`this.stringify(requestContext.req?.body)`, label `REQUEST`).
  - **Problem:**
    - When a mutation has its arguments written inline instead of passed as variables, the password can fall within those 75 characters.
    - Examples: `{"query":"mutation { changePassword(input: {currentPassword: \"…` reaches the value at about character 63, and `login` (`memberPassword`) behaves the same.
    - Anyone who can read the logs can see the password or part of it.
  - **Fix:**
    - Redact the password fields `memberPassword`, `currentPassword` and `newPassword` before logging.
    - Handle both forms: the values in `variables`, and inline values in the `query` string (e.g. replace the value after `memberPassword:` / `currentPassword:` / `newPassword:` with `"***"`).
    - Redact first, then truncate.
  - **Verify:**
    - `login`, `signup` and `changePassword`, each with inline arguments and with variables → the `REQUEST` log line contains `***`, never the password
    - other requests are logged as before
  - **Fixed:**
    - `redactRequestBody()` (`api/libs/utils.ts`) builds a redacted copy of the body; the real `req.body` is not changed.
    - The field list `sensitiveLogFields` is in `api/libs/config.ts`.
    - `LoggingInterceptor` redacts before it truncates.
    - It covers inline string and block-string values in the query, `variables` objects at any depth, scalar variables referenced by a password field (`memberPassword: $p`), and batched (array) bodies.
  - **Checked:**
    - 11 direct cases, including escaped quotes, nested signup variables, unchanged bodies without passwords, and that the original is not mutated.
    - A live `login` with an inline password, an input variable and scalar variables: the `REQUEST` lines show `***` or are cut before the value, and none of the test passwords appear anywhere in the API log.
- [x] **S13 — Password policy is too weak (D-26)**
  - **When:** raised while planning S11.
  - **Where:** `@Length(5, 12)` on `MemberInput.memberPassword` (signup), `LoginInput.memberPassword`, and `ChangePasswordInput.currentPassword` / `newPassword` (S11).
  - **Problem:** 5–12 characters is too weak, and the 12-character maximum blocks passphrases and generated passwords from password managers.
  - **Proposed:**
    - min 8, max 72 characters (the bcrypt limit) for `signup` and `changePassword.newPassword`
    - `login` and `changePassword.currentPassword` keep only a non-empty check, so existing 5–12 character passwords still work
  - **Before implementing:** record the policy as its own decision in `docs/decisions.md` (**Proposed** first). S11 keeps the current 5–12 rule until then.
  - **Verify (after the decision):**
    - signup / `changePassword` with 7 characters → validation error
    - 8 and 72 characters → OK
    - 73 characters → validation error
    - an existing 5-character password still logs in
  - **Decision:** D-26 (Accepted): min **8 characters**, max **72 bytes** (UTF-8, not 72 characters as proposed above: bcrypt's limit is in bytes), no composition rules.
  - **Fixed:**
    - `MemberInput.memberPassword` (signup) and `ChangePasswordInput.newPassword`: `@IsString()` + `@MinLength(passwordMinLength)` + `@IsByteLength(0, passwordMaxBytes)`, with the messages `PASSWORD_TOO_SHORT` / `PASSWORD_TOO_LONG`.
    - `LoginInput.memberPassword` and `ChangePasswordInput.currentPassword`: only `@IsNotEmpty()`.
    - The constants `passwordMinLength = 8` and `passwordMaxBytes = 72` are in `api/libs/config.ts`.
    - No `@Length(5, 12)` is left.
  - **Checked:** 32 direct cases.
    - New passwords: 7 characters and `''` → too short; 8 characters, a passphrase with spaces, 72 ASCII bytes, 36 Cyrillic letters (72 bytes) and 18 emoji (72 bytes) → OK; 73 ASCII bytes, 37 Cyrillic letters and 19 emoji → too long.
    - `login` and `currentPassword`: 1, 5, 13 and 200 characters → OK; `''` → rejected.
- [x] **S14 — `login` and `signup` return the password hash**
  - **When:** found while fixing S12.
  - **Where:** `api/components/member/member.service.ts`
    - `signup`: returns `newMember.toObject()`, which still holds the bcrypt hash that was just saved
    - `login`: loads the member with `.select('+memberPassword')` for the bcrypt check, then returns that same document
  - **Problem:**
    - The hash leaves the service. GraphQL doesn't send it to the client, because `Member` has no `memberPassword` field.
    - But the `RESPONSE` log (`LoggingInterceptor`) stringifies the resolver result, and today only the 75-character cut keeps the hash out of the log.
    - Any other code that receives the returned object would see the hash too.
  - **Fix:** the hash must never leave the service; don't rely on log truncation.
    - `login`: after the bcrypt check, return a plain object with `memberPassword` removed.
    - `signup`: remove `memberPassword` from the object after `create`.
    - Other member reads don't select the field (`select: false` in the schema). `changePassword` loads it but returns only `true`.
  - **Verify:**
    - the objects returned by `login` and `signup` have no `memberPassword` key, but still have `accessToken` and the other fields
    - login with a wrong password is still rejected
  - **Fixed:**
    - Both methods return `toObject()` with `delete result.memberPassword` before the token is created.
    - `login` used to return the Mongoose document itself (with the hash loaded); it now returns the plain object, like `signup`. The GraphQL output is unchanged.
  - **Checked:** with real Mongoose documents built from `Member.model.ts` (no DB):
    - the `signup` and `login` results have no `memberPassword` key and no `$2…` hash in their JSON, but still have `accessToken` and `memberNick`;
    - the stored document keeps the hash, so login still works;
    - a wrong password → `WRONG_PASSWORD`.

- [x] **S15 — GraphQL error logs echo input values, including passwords (fix first)**
  - **When:** found in the S10 log sweep; **confirmed live**.
  - **Where:** `api/app.module.ts`, `formatError`:
    - `console.log('GRAPHQL GLOBAL ERR:', error)` (24) prints the raw error;
    - `console.log('GRAPHQL GLOBAL ERR:', graphQLFormattedError)` (35) prints the formatted one.
  - **Problem:**
    - When a GraphQL variable has a missing or unknown field, graphql-js writes the **whole input object** into the error message (`BAD_USER_INPUT`), e.g. `Variable "$i" got invalid value { memberPassword: "…" }; Field "memberNick" … was not provided.`
    - Both log lines print that message, so the plain-text password is logged twice.
    - Live probes:
      - `login` via variables without `memberNick`;
      - `updateMember` with `memberPassword` in variables (what an old frontend sends after S11).

      Both test passwords appeared twice in the API log. A wrong-typed field echoes only its own value.
  - **Fix:** redact the `sensitiveLogFields` values in error messages before they are logged (reusing the S12 redaction), or log only the code and path for `BAD_USER_INPUT`.
  - **Verify:** repeat the live probes → the test passwords appear nowhere in the API log; other errors are still logged usefully.
  - **Fixed:**
    - New `redactSensitiveText()` (`api/libs/utils.ts`). It replaces the value after any `sensitiveLogFields` key with `"***"` in graphql-js text (`memberPassword: "…"`), JSON (`"memberPassword":"…"`) and GraphQL block strings, including escaped quotes. S12's `redactRequestBody` now uses it for the query text, so there is one redaction rule.
    - `sensitiveLogFields` now also contains `accessToken`.
    - `formatError` redacts the message, each entry if it's an array. The **redacted message is also what the client gets.**
    - The two raw log lines are replaced by one: `GRAPHQL ERROR [<code>] <path>: <message>`.
    - Unexpected errors (not a Nest `HttpException` or a `GraphQLError`, found with Apollo's `unwrapResolverError`) also log their stack, redacted.
  - **Checked:**
    - 13 direct cases for `redactSensitiveText` (graphql-js form, nested input, two fields, escaped quotes, the JSON form, `accessToken`, block strings, a stack, and three texts without secrets that stay unchanged) plus `accessToken` in request variables. The 11 S12 cases still pass after the switch.
    - Live: `login` without `memberNick`, `updateMember` with `memberPassword`, and an input carrying `accessToken`, all via variables → the client and the log show `"***"`. A `login` with an unknown nick and an inline `signup` with a bad phone are logged with their code and path. None of the 6 test secrets appear anywhere in the API log.
- [x] **S16 — The `RESPONSE` log prints response bodies; only truncation keeps secrets out**
  - **When:** found in the S10 log sweep.
  - **Where:** `api/libs/interceptor/logging.interceptor.ts`: `this.logger.log(`${this.stringify(data)} - …ms`, 'RESPONSE')` logs the first 75 characters of every resolver result.
  - **Problem:**
    - Secrets are in the response objects, and only the 75-character cut keeps them out of the log:
      - the new `accessToken` (the last key) in `login`, `signup` and `updateMember`;
      - the `memberPassword` hash in `memberData` (see the `$lookup` point below).
    - Raising the limit, or a differently shaped result, would log them.
    - S14 fixed this for `login` / `signup` only; the policy itself is the root cause.
  - **Fix (policy change):** the `RESPONSE` log records only the **operation name, duration and success/error**, never the body.
  - **Fix (separately, data minimisation):** add a `$project` that excludes `memberPassword` to the member `$lookup`s in `api/libs/config.ts`: `lookupMember`, `lookupFavorite`, `lookupVisit`, `lookupFollowingData` and `lookupFollowerData`.
    - `select: false` in `Member.model.ts` only applies to `find`, not to `aggregate`, so these lookups return the hash today.
    - GraphQL drops the field from responses, but the hash still travels through the resolvers and the interceptor.
  - **Verify:**
    - `login`, `signup`, `updateMember` and a product list → the `RESPONSE` lines show only the operation name, duration and status, with no token, hash or data;
    - after the `$project`, the `memberData` objects from the lookups have no `memberPassword` key;
    - the GraphQL responses are unchanged.
  - **Fixed:**
    - `LoggingInterceptor` logs `RESPONSE` as `<Query|Mutation> <fieldName> - <ms>ms - success|error`, never the body. The name comes from the resolver info, not the client's optional `operationName`. Errors now get a line too (before, only successful results were logged). The `REQUEST` line and its redaction (S12) are unchanged.
    - New shared stage `excludeMemberSecrets` (`{ $project: { memberPassword: 0 } }`) in `api/libs/config.ts`.
      - The five member `$lookup`s (`lookupMember`, `lookupFollowingData`, `lookupFollowerData`, `lookupFavorite`, `lookupVisit`) use it as their `pipeline`, in the `localField`/`foreignField` + `pipeline` form (MongoDB 5.0+).
      - Two aggregations that run on `members` directly had the same leak and were not in the original list: `getCreators` and `getAllMembersByAdmin` (`api/components/member/member.service.ts`). Both now run the stage right after `$match`.
    - `memberPassword` has no `@Field`, so the GraphQL schema and responses are unchanged (not a breaking change).

### Other bugs in surviving code
- [x] **B1 — `MembersInquiry.search` type**
  - **Where:** `api/libs/dto/member/member.input.ts:123–124`
  - **Fix:** `@Field(() => MISearch)` instead of `AISearch`.
  - **Verify:**
    - the generated GraphQL schema shows `MembersInquiry.search: MISearch!`
    - `getAllMembersByAdmin(input: { page: 1, limit: 10, search: { memberType: USER } })` still works
- [x] **B2 — `memberImage: null` breaks reads (D-15)**
  - **Where:** `api/libs/dto/member/member.update.ts:27–29` (`MemberUpdate`), `:75–77` (`MemberUpdateByAdmin`)
  - **Fix:** reject `null` for `memberImage`, e.g. `@ValidateIf((o) => o.memberImage !== undefined)` + `@IsString()`. Removing an image sends `''`.
  - **Verify:**
    - `updateMember(input: { memberImage: null })` → validation error
    - `{ memberImage: "" }` → OK
    - `getMember` afterwards returns a string, not a non-null GraphQL error
- [x] **B3 — Like schema uses the wrong enum**
  - **Where:** `api/schemas/Like.model.ts:2,8`
  - **Fix:** import and use `LikeGroup` instead of `ViewGroup`.
  - **Verify:**
    - `LikeSchema.path('likeGroup').enumValues` equals `Object.values(LikeGroup)`
    - `likeTargetMember` and `likeTargetBoardArticle` still work

    The values are identical today; they diverge in step 4, when `ViewGroup` gains `BRIEF`.
- [x] **B4 — Favorites list includes deleted items (D-16)**
  - **Where:** `api/components/like/like.service.ts:62`
  - **Fix:** add `{ $match: { 'favoriteProperty.propertyStatus': PropertyStatus.ACTIVE } }` after the `$unwind` and **before** `$facet`.
  - **Verify:** like a property, then set it to `DELETE` with `updateProperty` → `getFavorities` no longer lists it, and `metaCounter[0].total` drops by 1.
  - Step 8 renames this to `favoriteProduct.productStatus`. With `PAUSED`, the same filter also hides paused products.
- [x] **B5 — Visited list includes deleted items (D-16)**
  - **Where:** `api/components/view/view.service.ts:46`
  - **Fix:** add a `'visitedProperty.propertyStatus': ACTIVE` match after the `$unwind` and before `$facet`.
  - **Verify:** view a property, then delete it → `getVisited` no longer lists it, and the total drops by 1.
  - Step 8 renames it to `visitedProduct.productStatus`.
- [x] **B6 — Member comment counter goes to the author**
  - **Where:** `api/components/comment/comment.service.ts:50–55`
  - **Fix:** increment `memberComments` on `input.commentRefId` (the member commented on), not on the author's `memberId`.
  - **Verify:** member A comments on member B's profile → B's `memberComments` +1, and A's is unchanged.
- [x] **B7 — `createComment` doesn't check the target**
  - **Where:** `api/components/comment/comment.service.ts:24–28`
  - **Fix:** before `create`, check that the target exists and is active for its group:
    - `PROPERTY` → `propertyStatus: ACTIVE`
    - `ARTICLE` → `articleStatus: ACTIVE`
    - `MEMBER` → `memberStatus: ACTIVE`

    Otherwise throw `NO_DATA_FOUND` and create nothing.
  - **Verify:**
    - a comment on a random ObjectId → `NO_DATA_FOUND`, no comment stored, no counter changed
    - a comment on a deleted article → the same
    - a comment on an active article → success, `articleComments` +1
  - Step 8 adds `PRODUCT` (`ACTIVE` only, so `PAUSED` is rejected; D-16) and `BRIEF`.
- [x] **B8 — Board article `meLiked` is always empty**
  - **Where:** `api/components/board-article/board-article.service.ts:119`
  - **Fix:** `lookupAuthMemberLiked(memberId)` (the default `'$_id'`), not `'$followingId'`.
  - **Verify:** like an article, then call `getBoardArticles` as the same member → that article has `meLiked[0].myFavorite: true`.
- [x] **B9 — Self-engagement on member profiles (D-22)**
  - **Where:** `api/components/member/member.service.ts:99–106` (`getMember`), `:148–160` (`likeTargetMember`)
  - **Fix:** don't record a view when `memberId` equals `targetId`. Reject a self-like with `Message.NOT_ALLOWED_REQUEST`.
  - **Verify:**
    - A calls `getMember(A)` → `memberViews` unchanged
    - A calls `likeTargetMember(A)` → error, `memberLikes` unchanged
    - B viewing or liking A still counts
  - The product half (own product views and likes) is rewritten code, so it is fixed in Step 6.
- [x] **B10 — `updateMember` ignores its `memberStatus` filter**
  - **When:** found after Step 6 part 11.
  - **Where:** `api/components/member/member.service.ts:71–77`: `findByIdAndUpdate({ _id: memberId, memberStatus: MemberStatus.ACTIVE }, …)`
  - **Problem:**
    - An object is passed as the id. Mongoose casts it to its `_id` and drops `memberStatus: ACTIVE`. This is the same mistake as `removePropertyByAdmin`, fixed in Step 6 part 1.
    - The route guards accept any valid token (D-23), so a `BLOCK` or `DELETE` member with an unexpired token can still update their profile.
  - **Fix:** `findOneAndUpdate({ _id: memberId, memberStatus: MemberStatus.ACTIVE }, { $set: input }, { new: true })`.
  - **Verify:**
    - set a member to `BLOCK` in Compass, then call `updateMember` with their token → `UPDATE_FAILED`, and nothing changed
    - set them back to `ACTIVE` → the update works
  - **Fixed:** `findOneAndUpdate({ _id: memberId, memberStatus: MemberStatus.ACTIVE }, { $set: input }, { new: true })`. No other call in `apps/` passes an object as an id.
  - **Checked:**
    - Mongoose's own query cast (8.24.3, no DB): the old call's filter becomes `{ _id }`, which confirms the dropped status; the new one keeps `{ _id, memberStatus: "ACTIVE" }`.
    - `updateMember` with the real model building the query: `ACTIVE` → updated with a new `accessToken`; `BLOCK` / `DELETE` → `UPDATE_FAILED`.
- [x] **B11 — `@IsOptional()` lets `null` through to `$set` on required fields**
  - **When:** found after Step 6 part 11; `ProductUpdate.productTitle` was fixed on its own first.
  - **Problem:**
    - `@IsOptional()` skips every validator when the value is `null`.
    - The services pass the input to `findOneAndUpdate` / `findByIdAndUpdate`, which don't run schema validators, so `null` is stored even on required fields.
    - On `*Status` fields, `null` hides the document from every `ACTIVE` query, and the owner can't update it again, because the update matches `ACTIVE`.
  - **Where:**

    | DTO | Field | Schema |
    |---|---|---|
    | `MemberUpdate`, `MemberUpdateByAdmin` | `memberNick` | required, unique |
    | | `memberPhone` | required, unique |
    | `MemberUpdateByAdmin` | `memberStatus` | enum, default `ACTIVE` |
    | `BoardArticleUpdate` | `articleTitle`, `articleContent` | required |
    | | `articleStatus` | enum, default `ACTIVE` |
    | `CommentUpdate` | `commentContent` | required |
    | | `commentStatus` | enum, default `ACTIVE` |
    | `ProductUpdate` | `productStatus` | enum, default `ACTIVE` (`@IsIn` is skipped for `null`) |

    `memberPassword` is left out: S11 removes it from the update inputs.
  - **Correctly nullable, no change:**
    - `memberFullName` and `memberDesc`
    - `memberEmail` and `memberWhatsapp` (`null` removes the contact)
    - `articleImage` and `productDemoUrl`
    - ~~`productPrice`, which may be `null` for `FREE` / `CUSTOM` under D-03 (Step 6 part 12)~~ **Corrected:** until part 12, `productPrice` is still `required` in the schema and `Float!` in the output, so a stored `null` breaks every read of that product. It was added to the fix (see below).
  - **Fix:** the D-15 / B2 pattern for every field in the table: `@ValidateIf((o) => o.<field> !== undefined)` plus a type check (`@IsString()` or `@IsEnum(...)`), keeping the existing length and `@IsIn` rules.
  - **Verify:** for each field, `null` → validation error; leaving the field out → still works; a valid value → still works.
  - **Fixed:** `@IsOptional()` → `@ValidateIf((o) => o.<field> !== undefined)` with `@IsString()` (keeping the existing `@Length`) or `@IsEnum(...)`, for every field in the table, plus:
    - `ProductUpdate.productStatus`: `@ValidateIf` + the existing temporary `@IsIn([ACTIVE, DELETE])`. `@IsIn` itself rejects `null`, so no `@IsEnum` is needed while it exists (see the D-16 item in Step 6).
    - `ProductUpdate.productPrice`: `@ValidateIf` + `@IsNumber()`, so `null` is rejected **until part 12**, where D-03 replaces the rule (`null` for `FREE` / `CUSTOM`).
    - `BoardArticleUpdate` also covers `updateBoardArticleByAdmin`.
    - The optional fields above keep `@IsOptional()`, so `null` still clears them.
  - **Checked:** 29 direct validation cases.
    - All 12 changed fields: `null` → error, left out → OK, valid value → OK.
    - All 10 kept fields still accept `null`.
    - The existing rules still hold: `PAUSED` is rejected by the temporary guard; `memberNick` too short; `articleTitle` too long; `''` comment; an unknown `memberStatus`; a string price; `memberImage: null` (B2).
  - **API:** the GraphQL schema is unchanged. Clients that send `null` for fields they don't want to change must leave them out instead (Step 12 table).
- [x] **B12 — `memberPhone` has no format validation (D-25)**
  - **When:** found after Step 6 part 11.
  - **Where:**
    - `api/libs/dto/member/member.input.ts` (`MemberInput`, signup): only `@IsNotEmpty()`
    - `member.update.ts` (`MemberUpdate`, `MemberUpdateByAdmin`): only `@IsOptional()`
  - **Problem:**
    - Any string is accepted as a phone number, and `''` is accepted on update.
    - The field is required and unique (`Member.model.ts:24–28`), so junk values also take up the unique slot.
  - **Fix:** one phone rule shared by signup and both updates (e.g. E.164 like `whatsappNumberRegex`, with its own `Message`).
    - Choosing the format is a decision: record it in `docs/decisions.md` first.
    - Existing members with an invalid phone are only checked on their next update.
  - **Verify:** signup and update with `''`, letters, or a too-short or too-long number → validation error; a valid number → OK.
  - **Decision:** D-25 (Accepted): E.164, the same rule as `memberWhatsapp`. Options A (Korean `010…`) and C (no format) were rejected.
  - **Fixed:**
    - `whatsappNumberRegex` was **renamed to `e164PhoneRegex`** (`api/libs/config.ts`). It is the one shared rule for `memberPhone` and `memberWhatsapp`; the old name is gone from `apps/`.
    - `memberPhone` gets `@Matches(e164PhoneRegex, { message: Message.INVALID_PHONE })` in `MemberInput` (signup), `MemberUpdate` and `MemberUpdateByAdmin`.
    - New message `INVALID_PHONE`; `memberWhatsapp` keeps `INVALID_WHATSAPP`.
    - The update inputs keep the B11 `@ValidateIf` + `@IsString()`, so `null` is still rejected.
  - **Checked:** 45 direct cases.
    - 13 phone values in each of the 3 inputs: valid `+998…`, `+8210…`, `+1…`, and the 8- and 15-digit limits; rejected: `010…` without `+`, 7 and 16 digits, a country code starting with 0, spaces, dashes, `''` and letters.
    - Signup without a phone is still required; `null` on update is still rejected; leaving the phone out of an update is OK.
    - `memberWhatsapp` still validates with the same rule and its own message, and `null` still clears it.
  - **Data:** existing dev members with `010…` numbers keep working (login uses the nick). They must send E.164 the next time they update their phone (D-25).
- [x] **B13 — Debug and error logs print data they shouldn't**
  - **When:** found in the S10 log sweep.
  - **Where and problem:**
    - `api/components/like/like.service.ts:79`: `console.log('data:', data)` is a leftover debug line that prints the favorites aggregation. Node's default print depth hides `memberData` as `[Object]` today, so it's fragile, not leaking.
    - `api/components/member/member.service.ts:48` (`signup`), and the same `'Error: Service.model'` pattern in other services: they log the raw Mongo error message. A duplicate-key error (`E11000 … dup key: { memberPhone: "+998…" }`) includes the duplicated value (phone, nick) in the log.
  - **Fix:**
    - remove the debug `console.log` in `like.service.ts`;
    - log duplicate-key errors without the key values (e.g. the error code and the index name only).
  - **Verify:**
    - `getFavorities` → no `data:` line;
    - signup with an existing phone → the log line names the duplicate index, not the phone number; the client still gets `USED_MEMBER_NICK_OR_PHONE`.
  - **Fixed:**
    - Removed 7 debug logs in services: `console.log('data:', data)` in `like.service.ts`, and the `console.log('match:', match)` lines, which print filters built from client input, in `board-article.service.ts`, `follow.service.ts` (×2), `member.service.ts` (×2: `getCreators`, `getAllMembersByAdmin`) and `product.service.ts`. Service logs without data (`- Like modifier N -`, `memberStatsEditor: executed`, `- New View Insert -`) stay.
    - New helpers in `api/libs/utils.ts`:
      - `redactDuplicateKey()` replaces everything after `dup key: {` up to the end of the line with `***`. The collection and index names (e.g. `agentsHub.members index: memberPhone_1`) stay, so the log still names the field.
      - `describeDbError()` is the old `err instanceof Error ? …` message with that redaction applied.
    - The 6 `'Error: Service.model'` catch blocks (member `signup`, product, like, follow, board-article and comment creates) log `describeDbError(err)`. The thrown `Message.*` is unchanged.
    - E11000 errors that are not caught (`updateMember`, `updateMemberByAdmin`, `updateProduct`, `updateProductByAdmin`, and a `recordView` race) reach `formatError`. Its `GRAPHQL ERROR` line and stack line now apply `redactDuplicateKey`. The message returned to the client is unchanged; that leak is tracked in B15.
    - No GraphQL response changes.
- [x] **B14 — `ValidationPipe` messages never reach the client**
  - **When:** found while verifying S15.
  - **Where:** `api/app.module.ts`, `formatError`. It reads the message from `extensions.exception.response.message` or `extensions.response.message`, the shape older Nest versions used.
  - **Problem:**
    - In `@nestjs/apollo` 12 the details of a Nest `HttpException` are in **`extensions.originalError`** (`{ message, error, statusCode }`), so those reads never match.
    - Exceptions with a string message still arrive, because Nest copies that string into the error message.
    - But `ValidationPipe` puts its messages (an **array**) only in `originalError.message`, so the client gets just `"Bad Request Exception"`.
    - Every class-validator message is lost this way, e.g. `INVALID_PHONE`, `PASSWORD_TOO_SHORT` and the `productDesc` length.
  - **Fix:** read `extensions.originalError.message` first. The S15 redaction still applies to the result (string or array). Update `FormattedErrorExtensions` to the real shape.
  - **Verify:** live, check the actual response text:
    - signup with a bad phone → `INVALID_PHONE`;
    - signup with a 7-character password → `PASSWORD_TOO_SHORT`;
    - `createProduct` with a too-short `productDesc` → the class-validator length message;
    - a string-message exception (`NO_MEMBER_NICK`) is unchanged.
  - **Fixed:**
    - `formatError` reads `extensions.originalError?.message || formattedError.message`; the S15 redaction still applies.
    - `FormattedErrorExtensions` now describes the real `@nestjs/apollo` 12 shape (`originalError`, `status`); the old `exception` / `response` fields are gone.
  - **Checked live** (requests that fail validation, so nothing is written; `createProduct` with a CREATOR token signed by a throwaway `SECRET_TOKEN` that only the test process used). The response text:
    - bad phone → `INVALID_PHONE`; 7 characters → `PASSWORD_TOO_SHORT`; 73 bytes → `PASSWORD_TOO_LONG`; both errors → both messages;
    - `productDesc` of 19 / 3001 characters → the length messages;
    - `NO_MEMBER_NICK` and `TOKEN_NOT_EXIST` are unchanged;
    - the log line shows the same messages, with no test password.
  - **Response shape (decided):** the GraphQL spec defines `message` as a string.
    - For `ValidationPipe` errors, the messages are **joined with `"; "`** into `message`, and the original array goes to **`extensions.validationErrors`**, so the frontend can show them per field.
    - Both are redacted (S15).
    - Other errors have no `validationErrors`.
    - Rechecked live: 9 cases. The 6 validation cases above have a string `message` and the matching `validationErrors` (the two-error case gives `"…characters!; Phone number…"` and both entries). A Nest string exception, a guard exception and a graphql-js `BAD_USER_INPUT` (still redacted) have no `validationErrors`. No test secret appears in the log.
- [x] **B15 — Business errors are thrown as `InternalServerErrorException`**
  - **When:** found while verifying S15.
  - **Problem:** user mistakes such as an unknown nick or a wrong password are thrown as `InternalServerErrorException`, so the client gets `INTERNAL_SERVER_ERROR`. It can't tell a user error from a server fault, and monitoring counts every wrong password as a 500.
  - **Important, check first:** `@nestjs/apollo` 12 maps only 400 → `BAD_REQUEST`, 401 → `UNAUTHENTICATED`, 403 → `FORBIDDEN` and 422 → `BAD_USER_INPUT`. **Any other status, including 404 `NotFoundException`, still becomes `INTERNAL_SERVER_ERROR`**, with the real status in `extensions.status`, which our `formatError` drops. So the fix must also make `formatError` turn `extensions.status` 404 into a `NOT_FOUND` code (or keep `status`). Otherwise the 404 changes below are invisible to clients.
  - **Proposed classes** (paths under `api/components/`, lines as of commit `f18162e`):

    | Where | Message | Today | Proposed | Why |
    |---|---|---|---|---|
    | `member/member.service.ts:59` (login: nick missing or `DELETE`) | `NO_MEMBER_NICK` | 500 | **Unauthorized** | failed login |
    | `member/member.service.ts:65` (login: no stored password) | `NO_MEMBER_NICK` | 500 | **Unauthorized** | failed login |
    | `member/member.service.ts:69` (login) | `WRONG_PASSWORD` | 500 | **Unauthorized** | failed login |
    | `member/member.service.ts:61` (login) | `BLOCKED_USER` | 500 | **Forbidden** | known member, not allowed in |
    | `member/member.service.ts:84` (`updateMember`: caller not `ACTIVE`, B10) | `UPDATE_FAILED` | 500 | **Unauthorized** (`NOT_AUTHENTICATED`) | same rule as `changePassword` (D-23) |
    | `follow/follow.service.ts:25` (`subscribe` to yourself) | `SELF_SUBSCRIPTION_DENIED` | 500 | **BadRequest** | invalid request, like the D-22 self-like checks |
    | `follow/follow.resolver.ts:41, 54`, `follow/follow.service.ts:72, 104` (no member id in the search) | `BAD_REQUEST` | 500 | **BadRequest** | missing input |
    | `comment/comment.service.ts:74` (`commentRefId` not an ObjectId) | `NO_DATA_FOUND` | 500 | **BadRequest** | malformed input |
    | `product/product.service.ts:159` (`getCreatorProducts` asks for `DELETE`) | `NO_DATA_FOUND` | 500 | **BadRequest** | invalid filter |
    | `product/product.service.ts:61` (`getProduct`), `board-article/board-article.service.ts:58` (`getBoardArticle`), `member/member.service.ts:121` (`getMember`) | `NO_DATA_FOUND` | 500 | **NotFound** | target missing or not visible |
    | `product/product.service.ts:191`, `board-article/board-article.service.ts:138`, `member/member.service.ts:177` (like target) | `NO_DATA_FOUND` | 500 | **NotFound** | target missing or not `ACTIVE` |
    | `comment/comment.service.ts:90` (comment target) | `NO_DATA_FOUND` | 500 | **NotFound** | target missing or not `ACTIVE` |
    | `follow/follow.service.ts:62` (`unsubscribe`, not following) | `NO_DATA_FOUND` | 500 | **NotFound** | nothing to remove |
    | `product/product.service.ts:95`, `board-article/board-article.service.ts:84`, `comment/comment.service.ts:108` (owner updates) | `UPDATE_FAILED` | 500 | **NotFound** | missing, not yours, or not `ACTIVE`. Deliberately not Forbidden, so other members' items aren't revealed |
    | `product/product.service.ts:247`, `board-article/board-article.service.ts:192`, `member/member.service.ts:223` (admin updates) | `UPDATE_FAILED` | 500 | **NotFound** | target missing or not in an updatable status |
    | `product/product.service.ts:267`, `board-article/board-article.service.ts:210`, `comment/comment.service.ts:141` (admin removes) | `REMOVE_FAILED` | 500 | **NotFound** | no removable item with that id |

  - **Keep as `InternalServerErrorException`** (real server faults, or unreachable):
    - **Create `catch` blocks** (database errors): `board-article/board-article.service.ts:47`, `comment/comment.service.ts:42`.
    - **Stats editors and like-toggle results**, whose target was already checked: `product/product.service.ts:204, 283`, `board-article/board-article.service.ts:154, 221`, `member/member.service.ts:189, 241`.
    - **Upload write failures:** `member/member.resolver.ts:164, 203, 214`. A file over the size limit is a user error, but it arrives as a stream error; a 413-style code can be added later.
    - **`changePassword` `UPDATE_FAILED`** (`member/member.service.ts:107`): only possible in a race.
    - **Unreachable**, because `$facet` always returns exactly one document: `!result.length` / `!result` in `product/product.service.ts:134, 185, 232`, `board-article/board-article.service.ts:129, 181`, `member/member.service.ts:170, 216`, `follow/follow.service.ts:97, 130` and `comment/comment.service.ts:135`. Also `follow/follow.service.ts:29, 54`: `getMember` throws before these checks run. Keep them as 500 guards, or remove them in a cleanup.
  - **Already correct:** the auth guards (400 / 401 / 403); `changePassword` (400 / 401); the D-22 self-like checks and the duplicate like/follow/product creates (400); the uploader format and target checks (400); `signup` duplicates (400).
  - **Login messages:** with the proposed classes, `NO_MEMBER_NICK` vs `WRONG_PASSWORD` still tells anyone whether a nick exists (user enumeration). One generic message for both is a separate decision; record it before changing the messages. **Decided in D-27, done in Part 3.**
  - **Duplicate keys in updates (added in B13):** update methods without a catch (`updateMember`, `updateMemberByAdmin`, `updateProduct`, `updateProductByAdmin`) return the raw E11000 message to the client. Map duplicate-key errors to `USED_MEMBER_NICK_OR_PHONE` / a product title message. Since B13 the log redacts the value, but the client message still contains it.
  - **Side note:** `removeBoardArticleByAdmin` (`board-article/board-article.service.ts:203–210`) hard-deletes an article that is still `ACTIVE`, while `removeProductByAdmin` only removes items already set to `DELETE` (Step 6 part 1). Decide which rule is intended before changing either. **Decided in D-28 (option A), done in Part 4.**
  - **Split into 4 parts, one commit each:** 1. exception classes and status codes; 2. duplicate keys → `CONFLICT`; 3. login enumeration (D-27); 4. `removeBoardArticleByAdmin` rule (D-28).
  - **Part 1 done:**
    - Every case in the table above now throws the proposed class, with its message unchanged. The one exception is `updateMember` for a caller who isn't `ACTIVE`: it now throws `UnauthorizedException(NOT_AUTHENTICATED)` instead of `UPDATE_FAILED`. The login throws are left for Part 3; the "keep as 500" list is unchanged.
    - `formatError` turns `extensions.status` 404 into `NOT_FOUND` and 409 into `CONFLICT`. Other statuses are unchanged.
    - Guards: a missing token (`TOKEN_NOT_EXIST`) in `auth.guard.ts` and `roles.guard.ts` now throws 401 (`UNAUTHENTICATED`) instead of 400. The message is unchanged.
    - The client-visible codes are in the Step 12 table.
  - **Part 2 done:**
    - New helper `isDuplicateKeyError()` (`api/libs/utils.ts`) checks `code === 11000`, without importing the `mongodb` driver.
    - `updateMember`, `updateMemberByAdmin`, `updateProduct` and `updateProductByAdmin` catch errors from the update. A duplicate key throws `ConflictException` (`USED_MEMBER_NICK_OR_PHONE` for members, the new `USED_PRODUCT_TITLE` for products); any other error is rethrown unchanged (still `INTERNAL_SERVER_ERROR`, logged redacted since B13).
    - `createProduct` and `signup` keep their catch blocks. A duplicate key now throws `ConflictException` (`USED_PRODUCT_TITLE` / `USED_MEMBER_NICK_OR_PHONE`); other errors keep the old 400 (`CREATE_FAILED` / `USED_MEMBER_NICK_OR_PHONE`).
    - Every duplicate-key case now returns `CONFLICT`, and no raw E11000 message reaches the client.
    - The client-visible changes are in the Step 12 table.
  - **Part 3 done (D-27):**
    - `login`: an unknown nick, a `DELETE` member, no stored password and a wrong password all throw `UnauthorizedException(INVALID_CREDENTIALS)`. `BLOCK` is checked only after the password matches → `ForbiddenException(BLOCKED_USER)`.
    - Timing: `login` always runs one bcrypt compare, against `dummyPasswordHash` (`api/libs/config.ts`, cost 10) when there is no usable stored hash.
    - `NO_MEMBER_NICK` removed from `Message`; `WRONG_PASSWORD` stays for `changePassword`.
    - The client-visible changes are in the Step 12 table.
  - **Part 4 done (D-28, option A):**
    - `removeBoardArticleByAdmin` removes only articles with `articleStatus: DELETE`, the same rule as `removeProductByAdmin`. An `ACTIVE` article → `NotFoundException(REMOVE_FAILED)`.
    - No counter change in the remove: `memberArticles` is already decremented when the owner or an admin sets the article to `DELETE`. This also fixes the old drift, where an `ACTIVE` article removed in one step left the author's `memberArticles` one too high.
    - Orphaned comments and likes after a hard delete (articles and products) are not part of this change.
    - The client-visible change is in the Step 12 table.
  - **Verify (after the fix):** each listed case returns the proposed code (`BAD_REQUEST`, `UNAUTHENTICATED`, `FORBIDDEN` or `NOT_FOUND`) with its message, and real server faults still return `INTERNAL_SERVER_ERROR`.

- [x] **B16 — Nested `search` inputs are never validated**
  - **When:** found in Step 6 part 13.
  - **Where:** every `*Inquiry` with a nested `search` object outside products: `BoardArticlesInquiry` (`BAISearch`), `AllBoardArticlesInquiry` (`ABAISearch`), `CommentsInquiry` (`CISearch`), `FollowInquiry` (`FollowSearch`), `CreatorsInquiry` (`CRISearch`) and `MembersInquiry` (`MISearch`).
  - **Problem:** the `search` fields have only `@IsNotEmpty()`. Without `@ValidateNested()` and `@Type(() => …)`, class-validator never checks the rules inside `search`. Checked with the real `ValidationPipe`: a 500-character `search.text` passed although it has `@MaxLength(100)`. So `searchTextMaxLength` and the enum checks in these search types are not enforced today.
  - **Fix:** add `@ValidateNested()` + `@Type(() => <SearchType>)` to each `search` field, as the three product inquiries got in Step 6 part 13.
  - **Verify:** a 101-character `search.text` in `getBoardArticles`, `getComments`, `getCreators` and `getAllMembersByAdmin` → `BAD_REQUEST`; valid searches still work.
  - **Fixed:**
    - `@ValidateNested()` + `@Type(() => …)` on the `search` field of all six inquiries, so the rules inside `search` now run. These were the last nested inputs without it: no create or update input has an object field, and `PeriodsRange` has no validators.
    - `@IsMongoId()` on `BAISearch.memberId`, `CISearch.commentRefId`, `FollowSearch.followingId` and `FollowSearch.followerId`. A malformed id used to reach `shapeInToMongoObjectId` and fail as `INTERNAL_SERVER_ERROR`; now it's `BAD_REQUEST`.
    - `CRISearch.memberStatus` and `memberType` removed: `getCreators` always uses `CREATOR` + `ACTIVE` and ignored them. `MISearch` (admin) keeps both.
    - `ABAISearch`: no change (only enums with `@IsOptional`).
    - Checked with the real `ValidationPipe` (14 cases): valid searches pass for all six. A 101-character `text` in `BAISearch` / `CRISearch` / `MISearch` is rejected, and so are a malformed `memberId` / `commentRefId` / `followerId` and an empty `commentRefId`.
    - The client-visible changes are in the Step 12 table.

- [x] **B17 — Guards trust the JWT only; a blocked or deleted member's token keeps working**
  - **When:** found in Step 6 part 14 (D-16 question 5; first answered "acceptable", then corrected).
  - **Problem:** guards trust the JWT only. A blocked or deleted member's existing token keeps working until it expires (30 days). For example, a blocked owner can still open their own `PAUSED` product through `getProduct`.
  - **Fix:**
    - `AuthGuard` / `RolesGuard` must reject non-`ACTIVE` members (checked in the DB).
    - `WithoutGuard` must treat them as guests.
  - **Frontend:** on that error, clear the token and redirect to login.
  - `getProduct` and `isProductVisible` need no change: once the guards are fixed, a blocked or deleted owner arrives as a guest or is rejected.
  - **Fixed:**
    - New `AuthService.authenticate(authorization)`, the one check used by `AuthGuard`, `RolesGuard`, `WithoutGuard` and the contact resolver (D-23):
      - missing header → `UnauthorizedException(TOKEN_NOT_EXIST)`;
      - invalid, expired or malformed JWT → `UnauthorizedException(NOT_AUTHENTICATED)`. Before, the raw JWT error (`jwt expired`, `invalid signature`) reached the client as `INTERNAL_SERVER_ERROR` in `AuthGuard` / `RolesGuard`;
      - the member is loaded from the DB by `_id`: missing or `DELETE` → `UnauthorizedException(NOT_AUTHENTICATED)`, `BLOCK` → `ForbiddenException(BLOCKED_USER)`;
      - the returned `AuthPayload` (`_id`, `memberType`, `memberNick`) comes from the DB row, so a changed nick is current.
    - `AuthModule` registers the `Member` model (`MongooseModule.forFeature`).
    - `AuthGuard` uses `authenticate`. `RolesGuard` runs `authenticate` first, then the role check (`ONLY_SPECIFIC_ROLES_ALLOWED`). `WithoutGuard` catches every `authenticate` error and treats the caller as a guest.
    - `MemberContactResolver` uses `authenticate` instead of its own `verifyToken` + `exists({ memberStatus: ACTIVE })`. The behaviour is unchanged (blocked / deleted → `null` contacts, as D-23 already required).
    - Cost: one `members` read by `_id` per guarded request.
    - Checked with a fake JWT service and model: no header, a bad token, a missing member, `DELETE`, `BLOCK` and `ACTIVE` (with a changed nick) give the expected exception or payload.
    - The client-visible changes are in the Step 12 table.
  - **Follow-up, socket gateway (not changed):** the chat already checks `memberStatus: ACTIVE` in the DB when a client connects (`retrieveAuth`, D-19 condition 7), so blocked members connect as guests. But the check runs only on connect: a member blocked while connected can keep sending messages until they reconnect. Fix: re-check `memberStatus` in `handleMessage` before accepting a message and treat the sender as a guest if they're no longer `ACTIVE` (one read per message, at most 1/s because of the rate limit), or close the member's sockets when an admin blocks them.

- [x] **B18 — A malformed id argument returns `INTERNAL_SERVER_ERROR`**
  - **When:** found in Step 7 part 2; fixed in Step 8 part 6.
  - **Problem:** `getProduct(productId)` and `getBrief(briefId)` return `INTERNAL_SERVER_ERROR` for a malformed id, because `shapeInToMongoObjectId` throws (`new Types.ObjectId('abc')` → `BSONError`). B16 fixed this only for ids inside `search` inputs.
  - **Where (same pattern, found by grep):**
    - plain `String` id args passed to `shapeInToMongoObjectId`: `getProduct`, `likeTargetProduct`, `removeProductByAdmin` (`productId`); `getBrief`, `removeBriefByAdmin` (`briefId`, the latter added in Step 7 part 4); `getBoardArticle`, `likeTargetBoardArticle`, `removeBoardArticleByAdmin` (`articleId`); `removeCommentByAdmin` (`commentId`); `getMember`, `likeTargetMember` (`memberId`); `subscribe`, `unsubscribe` (`input`);
    - `_id` of the update inputs without `@IsMongoId()`, passed to `shapeInToMongoObjectId` by the resolver: `ProductUpdate` (`updateProduct`, `updateProductByAdmin`), `BoardArticleUpdate` (`updateBoardArticle`, `updateBoardArticleByAdmin`), `CommentUpdate` (`updateComment`). `BriefUpdate` already has it since Step 7 part 2.
    - `MemberUpdateByAdmin._id` has no `@IsMongoId()` either; it goes into `findOneAndUpdate` as a string, so a malformed id fails as a Mongoose `CastError` (the resulting error code was not checked).
  - **Fix:** validate string id args before they reach `shapeInToMongoObjectId` (e.g. a `ParseObjectIdPipe` used as `@Args('productId', ParseObjectIdPipe)`, or one shared check) and return `BAD_REQUEST`. Add `@IsMongoId()` to the four update `_id` fields above.
  - **Verify:** a malformed id (`'abc'`, `''`) in each operation above → `BAD_REQUEST`; valid ids still work. Add the client-visible change to the Step 12 table.
  - **Fixed in Step 8 part 6:**
    - New `ObjectIdPipe` (`libs/pipes/object-id.pipe.ts`), applied as `@Args('<name>', ObjectIdPipe)` to the 13 string id args above. It only checks the value (class-validator `isMongoId`: 24 hex characters, the same rule as `@IsMongoId`) and returns the string unchanged, so `shapeInToMongoObjectId` is unchanged. Mongoose `isValidObjectId` was not used: it also accepts any 12-character string.
    - A malformed id → `BadRequestException(['<arg> must be a mongodb id'])` (new `Message.INVALID_MONGO_ID`), the same text class-validator gives for DTO ids. The array form puts it in `extensions.validationErrors` too (B14).
    - `@IsMongoId()` added to `ProductUpdate._id`, `BoardArticleUpdate._id`, `CommentUpdate._id` and `MemberUpdateByAdmin._id`.
    - Guards run before pipes: a guest or a non-admin still gets the auth / role error first.
    - The client-visible change is in the Step 12 table.

- [x] **B19 — Deleting a comment never lowers the target's comment counter**
  - **When:** found while planning Step 8; fixed in Step 8 part 5.
  - **Problem:** `createComment` raises the target's `productComments` / `briefComments` / `articleComments` / `memberComments` by 1, but nothing lowers it:
    - `updateComment` with `commentStatus: DELETE` (owner) only `$set`s the status.
    - `removeCommentByAdmin` hard-deletes the comment (`ACTIVE` or `DELETE`) without touching the counter.

    So the counters drift upwards and no longer match the comments `getComments` returns.
  - **Fix:** deleting a comment lowers the target's `*Comments` counter **exactly once**, through the target's `*StatsEditor` (ER rule 5):
    - `updateComment`: the write is pinned to `commentStatus: ACTIVE` (compare-and-set, like D-29); −1 only if this write moved it to `DELETE`.
    - `removeCommentByAdmin`: −1 only if the removed comment was still `ACTIVE`; removing an already deleted comment changes nothing.
  - **Verify:** counters before/after for each group: owner `DELETE`, a second `DELETE` (→ `NOT_FOUND` `UPDATE_FAILED`, no change), admin remove of an `ACTIVE` comment (−1) and of a `DELETE` comment (no change).
  - **Done in Step 8 part 5:**
    - `CommentService.targetCommentsEditor(group, refId, modifier)`: the one place that changes a target's `*Comments`, through its stats editor; `createComment` (+1) uses it too.
    - `updateComment` keeps its `commentStatus: ACTIVE` filter as the compare-and-set; −1 when the returned comment is `DELETE`, i.e. this write moved it. A second `DELETE` (or any update of a deleted comment) → `NOT_FOUND` `UPDATE_FAILED`, no counter change.
    - `removeCommentByAdmin` uses `findOneAndDelete({ _id })` (instead of `findByIdAndDelete`, B10 pattern); −1 only if the removed comment was `ACTIVE`. Owner delete and admin remove racing each other still subtract once: whichever write sees `ACTIVE` does it.
    - Target already hard-deleted by an admin (`remove*ByAdmin`, only possible once it is `DELETE`): no counter left, so the counter step is skipped instead of failing with `UPDATE_FAILED` after the comment is gone.
    - Existing drift in the dev DB is not repaired: re-run `npm run seed`, which recreates the seed data. Manual data keeps its old counts.

- [x] **B20 — A failed counter increment after a create is reported as `CREATE_FAILED`**
  - **When:** found in Step 11 part 3, while writing the `ProductService` spec; fixed before part 4.
  - **Where:** `api/components/product/product.service.ts` (`createProduct`) and `api/components/brief/brief.service.ts` (`createBrief`).
  - **Problem:** the `try/catch` around `create` also covered the `memberProducts` / `memberBriefs` increment (`memberStatsEditor`). If the document was saved but the increment failed (e.g. the member no longer exists → `InternalServerErrorException(UPDATE_FAILED)`), the catch turned it into `BadRequestException(CREATE_FAILED)`:
    - the client was told the create failed, although the product or brief exists, so a retry hits the unique title index (products) or creates a second brief;
    - a server fault was reported as a client error (`BAD_REQUEST`), so monitoring didn't see it;
    - the counter is one too low, with nothing in the logs pointing to it.
  - **Fix:** the `try/catch` covers only the `create` call. Duplicate handling is unchanged (`createProduct`: E11000 → `ConflictException(USED_PRODUCT_TITLE)`, other errors → `CREATE_FAILED`; `createBrief`: any error → `CREATE_FAILED`). The increment runs after it, outside the catch, so its own error reaches the client unchanged (`INTERNAL_SERVER_ERROR` `UPDATE_FAILED`). This is the order `FollowService.subscribe` already uses.
  - **Not changed:** the document is still kept when the increment fails, and the counter stays one too low. Rolling back the create would need a transaction or a compensating delete; out of scope for the MVP.
  - **Same pattern elsewhere, not fixed:** `BoardArticleService.createBoardArticle` also wraps its `memberArticles` increment in the create `try/catch`. It already answers `InternalServerErrorException(CREATE_FAILED)`, so the error class is right and only the message is misleading. Fix it with the same change when board articles are next touched.
  - **API:** only the error of a server fault changes (`BAD_REQUEST` `CREATE_FAILED` → `INTERNAL_SERVER_ERROR` `UPDATE_FAILED`); no normal request is affected, so there is no Step 12 row.
  - **Verify:** `product.service.spec.ts` and `brief.service.spec.ts`: with `memberStatsEditor` rejecting, `createProduct` / `createBrief` reject with that `InternalServerErrorException(UPDATE_FAILED)`, not `CREATE_FAILED`. Both tests fail on the old code and pass with the fix; the existing create tests (duplicate title → `CONFLICT`, other errors → `CREATE_FAILED`, +1 on success) still pass.

- [x] **B21 — `RolesGuard` lets a method without `@Roles` through**
  - **When:** found in Step 11 part 5, while writing the guards spec; fixed before part 6.
  - **Where:** `api/components/auth/guards/roles.guard.ts`: `if (!roles) return true;`.
  - **Problem:** the guard failed open. A resolver method with `@UseGuards(RolesGuard)` but no `@Roles(...)` (e.g. a forgotten decorator on a new `*ByAdmin` method) was open to everyone, guests included, with no token check and no `authMember`. Nothing was exposed yet: all 19 `RolesGuard` methods had `@Roles` (12 `ADMIN`, 3 `CREATOR`, 3 `USER`, 1 `USER` + `CREATOR`), none applied the guard at class level, and it isn't registered globally (`APP_GUARD` / `useGlobalGuards`).
  - **Fix:** the guard fails closed. Missing or empty `@Roles` metadata (`@Roles()` allows no role) is a server misconfiguration: it logs `RolesGuard without @Roles on <Class>.<method>` with `console.error` and throws `InternalServerErrorException(SOMETHING_WENT_WRONG)` before `authenticate`, so no DB read happens and no `authMember` is set. The client gets a generic 500, not the method's internals. The rest of the guard is unchanged: `authenticate` first (401 / 403 `BLOCKED_USER`), then the role check (403 `ONLY_SPECIFIC_ROLES_ALLOWED`).
  - **API:** no change for any existing operation, so there is no Step 12 row.
  - **Verify:** `auth/guards/guards.spec.ts`:
    - without `@Roles` and with an empty `@Roles()` → 500 `SOMETHING_WENT_WRONG`, even with a valid token; `authenticate` is not called and `authMember` stays unset. Both tests fail on the old guard and pass with the fix.
    - a regression test loads every `*.resolver.ts` under `components/`, so new resolvers are covered without editing it, and lists each method guarded by `RolesGuard` (method or class level) without non-empty `@Roles`: none. It finds the 19 methods; with the `@Roles` of `removeCommentByAdmin` removed, it fails and names `CommentResolver.removeCommentByAdmin`.

- [x] **B22 — One bad list item can exit the whole API process**
  - **When:** found in the client walk-through (Step 13a): `getAllMembersByAdmin` on Nestar-era members (`memberType: "AGENT"`, no `memberBriefs`) answered with GraphQL errors, then Node printed the error again and exited.
  - **Where:** graphql-js 16 `completeListValue` + Node 15+ default for unhandled rejections; `main.ts` had no handler.
  - **Problem:** when one list item fails synchronously, the async fields of the other items keep running, and their later rejection has no handler. Node exits on it, so every request in flight fails and the API is down until restarted.
  - **Fix (D-34):** `registerProcessHandlers()` (`api/libs/process-handlers.ts`), the first call in both `main.ts` files, logs unhandled rejections (redacted) and keeps the process running. The bad data itself is fixed by `npm run migrate:legacy` (dry run by default).
  - **API:** no change; the client still gets the same GraphQL error.
  - **Verify:** `libs/process-handlers.spec.ts` runs the crash case in a child Node process: without the handler it exits after the response (the bug); with it, the response has the GraphQL error, the rejection is logged, and the process keeps running. The rule-break check (handler not registered) fails 3 tests.

- [x] **B24 — A repeat view never refreshed the view, and two parallel first views could fail the request**
  - **When:** found while planning D-42 ("who viewed your profile").
  - **Where:** `ViewService.recordView`: `findOne` and, if nothing was found, `create`.
  - **Problem:**
    - A repeat view changed nothing, so the view's `updatedAt` stayed at the first visit. `getVisited` sorts by `updatedAt`, so "recently visited" was really "first visited": an agent opened again yesterday did not move to the top.
    - Two requests of the same member at the same moment could both find nothing and both `create`; the second hit the unique index `{ memberId, viewRefId }` and the whole `getProduct` / `getMember` / `getBrief` / `getBoardArticle` failed with `INTERNAL_SERVER_ERROR`.
  - **Fix:** one atomic `updateOne({ memberId, viewRefId }, { $setOnInsert: { viewGroup } }, { upsert: true })`. Mongoose timestamps set `updatedAt` on every call and `createdAt` on insert. `recordView` now returns `true` only for an inserted view (`upsertedCount === 1`), so counters still grow once per member; a lost race (`E11000`) counts as a repeat view. It also takes the viewer's `MemberType` and records nothing for an ADMIN (D-42).
  - **API:** no change for the clients; `getVisited` orders by the latest visit.
  - **Verify:** `view/view.service.spec.ts` (upsert filter, first vs repeat view, lost race, other errors rethrown, admin). The member / product / brief specs check the new call. E2e (`who viewed your profile`): a second visit keeps `memberViews` at +1 and moves `visitedAt` later; checked on the in-memory MongoDB, not in the unit tests.

- [x] **B25 — An empty `LLM_PROVIDER=` switched the AI assistant off although a key was set**
  - **When:** found in production (December 2026): the assistant answered "No agents matched" with plain search results only; the API log said `No an LLM key`.
  - **Where:** `llmProviderFromEnv` (`assistant/llm-provider.from-env.ts`).
  - **Problem:** `api.env` had the line `LLM_PROVIDER=` with no value. `env.LLM_PROVIDER?.trim()` gave `''`, and `'' ?? fallback` keeps `''` (`??` only falls back on `null` and `undefined`), so no vendor was chosen and the key found (`GEMINI_API_KEY`) was ignored. Worked around in production by writing `LLM_PROVIDER=gemini`.
  - **Fix:** an empty or blank `LLM_PROVIDER` counts as not set (`|| undefined`), like a missing line: the first key found is used, as documented (D-57).
  - **API:** no change.
  - **Verify:** `gemini.provider.spec.ts`: an empty and a blank `LLM_PROVIDER` with a Gemini key gives Gemini, with a Claude key Claude, with no key the disabled provider. Without the fix the first three fail.

- [x] **B26 — An empty `PORT_API=` / `PORT_BATCH=` made an app listen on a random port**
  - **When:** found next to B25, looking for the same `env ?? fallback` pattern.
  - **Where:** `api/main.ts` (`PORT_API ?? 3000`) and `batch/main.ts` (`PORT_BATCH ?? 3008`).
  - **Problem:** a blank line in an env file gives `''`, `'' ?? 3000` keeps `''`, and `listen('')` lets the OS pick a free port: the app starts and looks healthy in its log, but nginx and the compose healthcheck can't reach it. Production was safe only because compose sets `PORT_API: '3005'`.
  - **Fix:** `portFromEnv(value, fallback)` in `libs/config.ts`: a trimmed whole number from 1 to 65535, anything else (missing, empty, blank, text, 0, too large) the fallback. Both `main.ts` use it and log the port they really listen on.
  - **API:** no change.
  - **Verify:** `libs/config.spec.ts` (`portFromEnv (B26)`): valid and trimmed values are taken, the seven bad ones fall back.

---

## Step 3 — Config (package names, DB name, env, app names)

### Package and scripts — `package.json`
- [x] `"name": "nestar"` → `agentshub` (line 2). `package-lock.json` lines 2 and 8 regenerate with `npm install`.
- [x] `start:prod` runs `dist/apps/nestar/main`, but the app is `nestar-api` (line 15). Fix the path, and rename it again if the app folder is renamed.
- [x] `start:dev:batch` / `start:prod:batch` refer to `nestar-batch` (lines 13 and 16).
- [x] `test:e2e` points to `./test/jest-e2e.json`, which does not exist (line 22). The configs are `apps/*/test/jest-e2e.json`.
- [x] `format` / `lint` globs include `libs/**` and `test/**`, which don't exist at the root (lines 10 and 17). Harmless; clean up optionally.
- [ ] Empty `description` / `author` fields (lines 4–5).

### Monorepo app names — `nest-cli.json`
- [x] Rename the apps `nestar-api` / `nestar-batch` → `agentshub-api` / `agentshub-batch`, before any domain change (D-12, Accepted). This affects:
  - `nest-cli.json` (`sourceRoot`, `root`, `projects.*`, `tsConfigPath`; lines 4, 8, 11, 13–29)
  - `apps/nestar-api/tsconfig.app.json` line 5 and `apps/nestar-batch/tsconfig.app.json` line 5 (`outDir`)
  - every `../../nestar-api/src/...` import in the batch app (see Step 10)
  - the `package.json` scripts above
  - the folder names in `CLAUDE.md`
  - the existing `dist/apps/nestar-*` build output (delete and rebuild)

### Database and environment — `.env` (gitignored)
- [x] `MONGODB_DEV` and `MONGODB_PROD` both point to the database **`Nestar`**. Point `MONGODB_DEV` to a new, empty database **`agentsHub`**, so the original Nestar data stays untouched (D-01, D-13).
- [x] `MONGODB_PROD`: the production database name is decided at deploy time (D-13). Until then, it must not point to `Nestar`.
- [x] No Nestar data is migrated (D-13, Accepted). Write a seed script (creators, users, products, briefs) for development.
  - **Done:** `npm run seed` (`scripts/seed/`) creates, through the API's services and after checking the API's DTOs:
    - 4 creators and 4 users, one of them `BLOCK`
    - 12 products covering every category and pricing, with one `PAUSED` and one `DELETE`
    - 8 briefs by the seed users, with two `CLOSED` and one `DELETE` (Step 7 part 5)
    - 4 board articles
    - follows, likes, views and comments
    - Seed members' nicks start with `seed_`, and all of them use `SEED_PASSWORD`.
    - The placeholder images in `scripts/seed/images/` are copied into `uploads/product/`.
  - **Rules:**
    - It refuses `NODE_ENV=production`, and also refuses when `MONGODB_DEV` equals `MONGODB_PROD`. It never drops a collection.
    - A re-run deletes the seed members and everything by or pointing at them in one transaction, then recreates them. A replica set is needed; Atlas is one.
    - Manual records are never deleted, except likes, views, comments and follows pointing at seed records. Manual counters are corrected for those deletes.
    - The first admin is created only if missing (D-14, `npm run create-admin`).
- [x] No `.env.example` exists. Add one listing `PORT_API`, `PORT_BATCH`, `MONGODB_DEV`, `MONGODB_PROD` and `SECRET_TOKEN`.
- [x] Both `api/database/database.module.ts` and `batch/database/database.module.ts` (line 9) pick the URI by `NODE_ENV`. No change needed; keep them in sync.

### Branding strings
- [x] `api/app.service.ts:6`: `'Hello to Nestar API server!'`
- [x] `batch/batch.service.ts:74`: `'Hello to Nestar BATCH server!'`
- [x] `README.md`: stock NestJS README. Replace it with an AgentsHub README.
- [x] `AGENTS.md` and `SKILLS.md` call the project **"Petoria"**. Correct them to AgentsHub.
- [x] `CLAUDE.md`: update the app names and paths after the rename. Also remove the "Known issues" entries once they are fixed.

### Uploads
- Moved to Step 6 (Uploads). Step 3 is naming and config only and must not change behaviour.

---

## Step 4 — Enums (`api/libs/enums/`)

- [x] `member.enum.ts:5`: `MemberType.AGENT = 'AGENT'` → `CREATOR = 'CREATOR'`. All users changed in the same step: signup `@IsIn` (S1), `@Roles` in `checkAuthRoles` and `property.resolver.ts`, the `getAgents` match, and the batch ranking (`batch.service.ts`). Existing dev members with `memberType: 'AGENT'` must be migrated with `updateMany` and log in again.
- [x] `property.enum.ts` → rename to `product.enum.ts`. **Deferred to Step 6:** the Property schema, DTOs, services and the batch still use this file, so the rename and the deletes below happen when their users go (the build must stay green).
  - [x] Delete `PropertyType` (APARTMENT/VILLA/HOUSE, lines 3–10). Step 6.
  - [x] Delete `PropertyLocation` (Korean cities, lines 21–34) (D-10). Step 6.
    - Both deleted in Step 6 part 5, together with the fields that used them. `SOLD` was removed from `PropertyStatus` in the same part, so `property.enum.ts` now holds only `PropertyStatus { ACTIVE, DELETE }`.
    - `property.enum.ts` was deleted in Step 6 part 7, not part 9. `ProductStatus` already existed in `product.enum.ts`, so the rename switched every user to it.
  - [x] `PropertyStatus { ACTIVE, SOLD, DELETE }` → `ProductStatus { ACTIVE, PAUSED, DELETE }`. `SOLD` goes away together with `soldAt` (D-10). `ProductStatus` is added in a new `product.enum.ts`; deleting `PropertyStatus` is Step 6.
  - [x] Add `ProductPricing { FREE, ONE_TIME, SUBSCRIPTION, CUSTOM }` (D-03). In `product.enum.ts`.
- [x] New `AgentCategory { CUSTOMER_SUPPORT, SALES, MARKETING, CONTENT, DATA_ANALYSIS, AUTOMATION, EDUCATION, OTHER }`. Put it in its own file (e.g. `agent-category.enum.ts`), because products and briefs share it (D-09).
- [x] New `brief.enum.ts`: `BriefStatus { OPEN, CLOSED, DELETE }`.
- [x] `like.enum.ts:5`: `LikeGroup.PROPERTY` → `PRODUCT`. **No** `BRIEF` (briefs can't be liked). `PRODUCT` is added; `PROPERTY` is removed in Step 6.
- [x] `view.enum.ts:6`: `ViewGroup.PROPERTY` → `PRODUCT`, and add `BRIEF`. `PROPERTY` is removed in Step 6.
- [x] `comment.enum.ts:14`: `CommentGroup.PROPERTY` → `PRODUCT`, and add `BRIEF`. `PROPERTY` is removed in Step 6.
- [x] `notification.enum.ts:22`: `NotificationGroup.PROPERTY` → `PRODUCT`, and add `BRIEF`. `PROPERTY` is removed in Step 6.
- [x] `common.enum.ts`: add `Message` strings for the new rules, such as:
  - price required, or price not allowed, for the given pricing (D-03)
  - budget must be > 0 (D-04)
  - deadline must be in the future (D-05)
  - brief already closed
- [x] Each rename changes the GraphQL enum value. Changing them together with Steps 5–8 keeps the API compiling. Every usage is listed below.
- [x] **Step 6 cleanup:** remove `PROPERTY` from `LikeGroup`, `ViewGroup`, `CommentGroup` and `NotificationGroup`, and delete `property.enum.ts`.
  - **Done in Step 6 part 7:** `property.enum.ts` deleted. No code uses the `PROPERTY` values any more, and the migration converted the stored rows. **Done in Step 6 part 9:** the 4 `PROPERTY` values removed.
  - **Precondition (checked on 2026-10-06, before the values were removed):** this read-only check in the dev DB had to return 0 for all four counts, and it did. Mongoose takes its `enum:` lists from these enums, so a leftover `PROPERTY` row would be rejected on its next save. Run the same check on any other database before deploying part 9.
    ```js
    const d = db.getSiblingDB('agentsHub');
    printjson({
    	likes: d.likes.countDocuments({ likeGroup: 'PROPERTY' }),
    	views: d.views.countDocuments({ viewGroup: 'PROPERTY' }),
    	comments: d.comments.countDocuments({ commentGroup: 'PROPERTY' }),
    	notifications: d.notifications.countDocuments({ notificationGroup: 'PROPERTY' }),
    });
    ```
  - Only `CommentGroup` is part of the GraphQL schema (`createComment` input, `Comment` output). `LikeGroup`, `ViewGroup` and `NotificationGroup` are not exposed by any operation, so removing their value is not an API change.

---

## Step 5 — Member

### Schema — `api/schemas/Member.model.ts`
- [x] Remove `memberAddress` (lines 51–53).
- [x] `memberProperties` → `memberProducts` (lines 59–62). **Expand done in Step 5:** `memberProducts` is added next to `memberProperties`. Removing `memberProperties` is Step 6, when the Property service and the batch stop using it (the build must stay green).
  - **Done in Step 6 part 8:** `memberProperties` removed from the schema. Existing values were moved to `memberProducts` by `scripts/migrations/step6-part8-member-products.mongosh.js`.
- [x] Add `memberBriefs: { type: Number, default: 0 }`.
- [x] Add `memberEmail` and `memberWhatsapp` (String, optional). Stored only; they are not GraphQL fields until D-07 is implemented.
- [x] `memberImage` default stays `''` (line 48); the ER doc now matches (D-15). No schema change. Do **not** add Mongoose `required: true`, because it rejects `''`.
- `memberImage: null` on update (D-15): fixed in Step 2.5 (B2).

### DTOs — `api/libs/dto/member/`
- [x] `member.ts`:
  - remove `memberAddress` (35–36)
  - `memberProperties` → `memberProducts` (41–42)
  - add `memberBriefs`, plus `memberEmail` and `memberWhatsapp` as nullable fields

  **Done in Step 5:** `memberAddress` removed; `memberProducts` and `memberBriefs` added. **Done in Step 6 part 8:** the `memberProperties` `@Field` removed (a GraphQL change, already in the Step 12 table). `memberEmail` / `memberWhatsapp` became nullable fields in [Step 9](#step-9--contact-visibility-d-07) (D-07).
- [x] `member.input.ts`:
  - `AgentsInquiry` (61) → `CreatorsInquiry`
  - its `AISearch` class (46) → e.g. `CISearch`
  - the import of `aviableAgentSorts` (5, 73)

  **Done in Step 5:** `AISearch` became **`CRISearch`**, not `CISearch`. `comment.input.ts:27` already defines a `CISearch` input, and GraphQL type names must be unique.
- `MembersInquiry.search` type: fixed in Step 2.5 (B1).
- Signup `memberType` restriction and removal from `MemberUpdateByAdmin` (D-14): fixed in Step 2.5 (S1). Keep the `@IsIn` list intact through step 4's `AGENT → CREATOR` rename.
- [x] `member.update.ts`:
  - `memberAdress` (typo; it never matched the schema) at lines 32–33 and 80–81: remove it
  - add `memberEmail` (`@IsEmail`) and `memberWhatsapp` to `MemberUpdate` and `MemberUpdateByAdmin`

  **Done in Step 5:** `memberAdress` removed from both inputs. `memberEmail` (`@IsEmail`, max 254 characters) and `memberWhatsapp` (E.164, e.g. `+998901234567`) added to both, with the limits in `libs/config.ts`. `null` removes a contact; `''` is rejected. They are write-only until D-07 adds them to the `Member` output type.

### Service — `api/components/member/member.service.ts`
- [x] `getAgents` (123) → `getCreators`. It filters `memberType: MemberType.AGENT` (126).
- [x] `getAgents` checks `if (!result)` instead of `!result.length` (144). Make it consistent with the other list queries.
  - Fixed in `getCreators` (Step 5, its own `fix:` commit). No behaviour change: `$facet` always returns one document, so an empty result is `list: []`, not an error.
- Contact visibility for `memberEmail` / `memberWhatsapp` (D-07): `getMember` (87), the list queries and the `$lookup`s return the whole document. **Moved to [Step 9 — Contact visibility (D-07)](#step-9--contact-visibility-d-07)**, together with the list of paths that must hide the fields from guests.
- [x] `memberStatsEditor` callers that pass `'memberProperties'` are listed in Step 6.
  - Done in Step 6 part 8: all 3 callers (`createProduct`, `updateProduct`, `updateProductByAdmin`) pass `'memberProducts'`.

### Resolver — `api/components/member/member.resolver.ts`
- [x] `getAgents` query (72–77) → `getCreators`, using `CreatorsInquiry`.
- [x] `checkAuthRoles` uses `@Roles(MemberType.USER, MemberType.AGENT)` (44).
  - Already fixed in Step 4: `@Roles(MemberType.USER, MemberType.CREATOR)`.

### Config — `api/libs/config.ts`
- [x] `aviableAgentSorts` (6) → `aviableCreatorSorts`. Consider adding `memberProducts`.
  - Renamed with the same values. Adding `memberProducts` is deferred to Step 6, when the counter is actually maintained.
  - [ ] The counter is maintained since Step 6 part 8. Adding `memberProducts` as a sort option is still open: it is a new API option, so it was kept out of the pure-rename part.

### Auth side effect
- [ ] `api/components/auth/auth.service.ts:21–31` puts the **whole member** in the JWT, and `RolesGuard` (`guards/roles.guard.ts:30`) reads `memberType` from the token. Tokens issued before the rename still carry `AGENT` and `memberProperties` for up to 30 days. Rotate `SECRET_TOKEN` or force a re-login after the migration.
  - The whole-member payload itself is a security item: see **S9** in Step 2.5 (fix before D-07).

---

## Step 6 — Product (replaces Property)

> **Part 7 (pure Property → Product rename) verified on 2026-10-05.**
> - Both apps build with 0 errors, and the API starts with the new GraphQL schema (`Product`, `ProductStatus`, `CreatorProductsInquiry`, `CPISearch`; no `Property` types).
> - The dev DB migration `scripts/migrations/step6-part7-property-to-product.mongosh.js` ran on the dev DB. Every check was 0: no `properties` collection, no `property*` keys in `products`, and no `PROPERTY` likes, views, comments or notifications.
> - Postman smoke tests passed for all 9 renamed operations, plus `getFavorities`, `getVisited` and `createComment(PRODUCT)`, including the temporary `PAUSED` rejection on `updateProduct` / `updateProductByAdmin`.
> - Deliberately left for later parts: `memberProperties` (part 8), the `PROPERTY` enum values (part 9), and the `property` upload target (part 10).

> **Part 8 (`memberProperties` → `memberProducts`) verified on 2026-10-06.**
> - Both apps build with 0 errors. The GraphQL `Member` type has `memberProducts` and no `memberProperties`.
> - The dev DB migration `scripts/migrations/step6-part8-member-products.mongosh.js` ran; no member has `memberProperties` any more.
> - Postman smoke tests passed: `createProduct` adds 1 to `memberProducts`, and owner and admin `DELETE` each subtract 1. Querying `memberProperties` is rejected by schema validation, and `getCreators` returns `memberProducts`.
> - Still open from this area: `memberProducts` as a creator sort option (Step 5 config) and the D-22 creator formula (Step 10).

### Files to rename
- [x] `api/schemas/Property.model.ts` → `Product.model.ts`
- [x] `api/libs/dto/property/{property,property.input,property.update}.ts` → `libs/dto/product/product*.ts`
- [x] `api/components/property/{property.module,property.resolver,property.service}.ts` → `components/product/product*.ts`
- [x] `api/components/components.module.ts:3,15`: `PropertyModule` → `ProductModule`
  - Done in Step 6 part 7 (`git mv`). `libs/enums/property.enum.ts` was deleted; the code uses the existing `ProductStatus` from `product.enum.ts`.

### Schema — `Property.model.ts` → `Product.model.ts`
- [x] Remove these fields (D-10):
  - `propertyType` (6–10)
  - `propertyLocation` (18–22)
  - `propertyAddress` (24–27)
  - `propertySquare` (39–42)
  - `propertyBeds` (44–47)
  - `propertyRooms` (49–52)
  - `propertyBarter` (83–86)
  - `propertyRent` (88–91)
  - `soldAt` (99–101)
  - `constructedAt` (107–109)

  Done in Step 6 part 5, together with the output DTO, the inputs and the service.
- [x] Rename `property*` → `product*`: Status, Title, Price, Views, Likes, Comments, Rank, Images and Desc.
  - Done in Step 6 part 7. Existing documents were renamed by the migration script.
- [x] `productPrice`: `required: true` (36) → optional (D-03).
  - Done in Step 6 part 12: no `required`; the rule is checked in `ProductService` (D-03).
- [x] Make productDesc required (schema + input validation) (D-18):
  - schema: `propertyDesc` (79–81) → `productDesc: { type: String, required: true }`
  - `ProductInput`: `@IsNotEmpty()` instead of `@IsOptional()`; keep `@Length`
  - `Product` output type: non-null `@Field(() => String)` instead of `nullable: true` (`property.ts:54–55`)
  - `ProductUpdate`: stays optional, but must reject `null` and `''` so the description can't be cleared
  - Done in Step 6 part 11. The length is **20–3000** characters (not the old 5–500) on create and update, because it is the main text for semantic search later (D-18). The limits are `productDescMinLength` / `productDescMaxLength` in `libs/config.ts`. The update uses `@ValidateIf(… !== undefined)`, so `null` and `''` are rejected (D-15 pattern).
- [x] Add these fields:
  - `productCategory` (AgentCategory, required)
  - `productPricing` (ProductPricing, required)
  - `productDemoUrl` (String)
  - `productTags` ([String])
  - Done in Step 6 part 11 (schema, output, create and update inputs). Rules:
    - `productDemoUrl`: http(s) with protocol, max 500 characters; `null` on update removes it.
    - `productTags`: max 10, 1–30 characters each, not blank. Saved trimmed, lowercased and without duplicates by `normalizeTags()` (`libs/utils.ts`) in `createProduct`, `updateProduct` and `updateProductByAdmin`. On update, `null` is rejected and `[]` removes all tags.
    - `productCategory` / `productPricing` on update: `null` is rejected.
  - Dev data: the old test products lacked the new required fields, and one such product breaks every product read and list (non-null GraphQL fields). `scripts/migrations/step6-part11-delete-test-products.mongosh.js` deletes them together with their likes, views, comments and notifications, and resets `memberProducts` (option B; D-13, the seed script replaces them). Run it before starting the part 11 API.
- [x] `collection: 'properties'` (111) → `'products'`.
  - Done in Step 6 part 7. The migration script renamed the collection.
- [x] Replace the unique index `{ propertyType, propertyLocation, propertyTitle, propertyPrice }` (114) with the indexes from the ER doc:
  - unique `{ memberId: 1, productTitle: 1 }`
  - `{ memberId: 1, productStatus: 1 }`
  - `{ productCategory: 1, productStatus: 1 }`
  - `{ productStatus: 1, productRank: -1 }`

  **Done in Step 6 part 5:** the old unique index is replaced with unique `{ memberId, propertyTitle }`, `{ memberId, propertyStatus }` and `{ propertyStatus, propertyRank: -1 }`. Mongoose doesn't drop old indexes, so `propertyType_1_propertyLocation_1_propertyTitle_1_propertyPrice_1` must be dropped by hand in any existing `properties` collection. **Done in Step 6 part 7:** the `product*` index names. The migration script dropped the old indexes and created the new ones. **Done in Step 6 part 11:** the `{ productCategory, productStatus }` index.
- [x] Mongoose model name `'Property'` → `'Product'`. It is used in `property.module.ts:15`, `property.service.ts:29`, `batch/batch.module.ts:16`, `batch/batch.service.ts:12` and the `ref: 'Property'` in `Notification.model.ts:47`.
  - Done in Step 6 part 7 (also `comment.module.ts` and `comment.service.ts`).

### DTO — `property.ts` → `product.ts`
- [x] `Property` / `Properties` → `Product` / `Products`.
  - Done in Step 6 part 7.
- [x] Remove `propertyType`, `propertyLocation`, `propertyAddress`, `propertySquare`, `propertyBeds`, `propertyRooms`, `propertyBarter`, `propertyRent`, `soldAt` and `constructedAt` (12–37, 57–61, 66–73).
  - Done in Step 6 part 5.
- [x] `propertyType`, `propertyStatus` and `propertyLocation` are exposed as `@Field(() => String)`, not as their enums (12–19). Use `@Field(() => ProductStatus)` and so on for the new enum fields. (bug, fix in its own commit)
  - `propertyType` and `propertyLocation` were removed in Step 6 part 5 (D-10). `propertyStatus` was fixed in Step 6 part 6: it is now `@Field(() => PropertyStatus)`, and the part 7 rename carries it over as `ProductStatus`. The enum rule for the new fields is tracked in the next item.
- [x] Add `productCategory`, `productPricing`, `productPrice` (nullable Float), `productDemoUrl` (nullable) and `productTags` (nullable `[String]`).
  - **Done in Step 6 part 11:** `productCategory: AgentCategory!`, `productPricing: ProductPricing!`, `productDemoUrl: String`, `productTags: [String!]`, and `productDesc: String!`. **Done in Step 6 part 12:** `productPrice: Float` (nullable; `null` for `FREE` / `CUSTOM`).
  - `productCategory` and `productPricing` must be `@Field(() => AgentCategory)` / `@Field(() => ProductPricing)`, not `String` (see the item above).

### DTO — `property.input.ts` → `product.input.ts`
- [x] `PropertyInput` (9–70) → `ProductInput`:
  - drop Type, Location, Address, Square, Beds, Rooms, Barter, Rent and `constructedAt`
  - make `productPrice` optional (`@Min` > 0 is checked in the service, D-03)
  - `productImages`: `@ArrayMinSize(1)`
  - `productDesc`: required (D-18; see the schema item above)
  - `productDemoUrl`: `@IsUrl({ protocols: ['http','https'], require_protocol: true })`
  - `productTags`: optional `[String]`

  **Done in Step 6 part 5:** the dropped fields (first sub-point). **Done in Step 6 part 7:** the rename. **Done in Step 6 part 11:** `productCategory` / `productPricing` required, image minimum (`@ArrayMinSize(1)`), required desc (20–3000), demo URL and tags. **Done in Step 6 part 12:** optional price (`@IsOptional() @IsNumber()`); the D-03 check is in the service.
- [x] Remove `SquaresRange` (81–88). Decide whether `PeriodsRange` (90–97) is still needed.
  - Done in Step 6 part 5. `SquaresRange` is deleted. `PeriodsRange` is kept, because filtering listings by `createdAt` is still useful.
- [x] `PricesRange` (73–79) uses `Int`. Prices are Float in USD (D-06), so use `Float`. Per D-03, price filters must only match `ONE_TIME` / `SUBSCRIPTION`.
  - Done in Step 6 part 13: `start` / `end` are `Float` (≥ 0); a price range only matches `ONE_TIME` / `SUBSCRIPTION` products, and `start > end` is rejected.
- [x] `PIsearch` (99–141):
  - remove `locationList`, `typeList`, `roomsList`, `bedsList`, `options` and `squaresRange`
  - add `categoryList: AgentCategory[]`, `pricingList: ProductPricing[]` and `tagList?`

  **Done in Step 6 part 5:** the removals (first sub-point). **Done in Step 6 part 13:** `categoryList`, `pricingList` and `tagList` (all tags must match), in a shared abstract `ProductFilters` input that `PIsearch`, `CPISearch` and `ALPISearch` extend.
- [x] `PropertiesInquiry` (144) → `ProductsInquiry`.
  - Done in Step 6 part 7. `PIsearch` keeps its name (the letters still fit "Product").
- [x] `AgentPropertiesInquiry` (177) → `CreatorProductsInquiry`. `APISearch.propertyStatus` → `productStatus`.
  - Done in Step 6 part 7. `APISearch` became `CPISearch` (the "A" was the agent role, like `AISearch` → `CRISearch` in Step 5).
- [x] `AllPropertiesInquiry` (214) → `AllProductsInquiry`. In `ALPISearch`, `propertyLocationList` (209) → `productCategoryList`.
  - **Done in Step 6 part 5:** `propertyLocationList` was removed. **Done in Step 6 part 7:** the `AllProductsInquiry` rename (`ALPISearch` keeps its name; `propertyStatus` → `productStatus`). **Done in Step 6 part 13:** `ALPISearch` has the shared filters, including `categoryList` (named like the public filter, not `productCategoryList`), plus `memberId` and `periodsRange`.
- [x] `OrdinaryInquiry` (240–250) is generic, but it lives in the property DTO and is imported by `like.service.ts:8` and `view.service.ts:6`. Move it to a shared place, e.g. `libs/dto/common.input.ts`.
  - Moved to `libs/dto/common.input.ts` in Step 6 part 4. Like, view and the property service/resolver import it from there. The GraphQL type name and fields are unchanged, so it is not an API change.

### DTO — `property.update.ts` → `product.update.ts`
- [x] Remove Type, Location, Address, Square, Beds, Rooms, Barter, Rent, `soldAt` and `constructedAt`.
  - Done in Step 6 part 5.
- [x] Add `productCategory`, `productPricing`, `productPrice`, `productDemoUrl` and `productTags`.
  - **Done in Step 6 part 11:** category, pricing, demo URL and tags. `productImages` now rejects `null` and `[]`. **Done in Step 6 part 12:** `productPrice` accepts `null` (clears the price); the D-03 check runs on the merged values in the service.
- [x] (bug, fix in its own commit) `ProductUpdate.productTitle` uses `@IsOptional()`, which lets `null` through. The service then `$set`s `null` on a required field (`findOneAndUpdate` doesn't run schema validators). Reject `null` with the same `@ValidateIf(… !== undefined)` pattern. Found during Step 6 part 11.
  - Fixed: `@ValidateIf((o) => o.productTitle !== undefined)` + `@IsString()` + `@Length(3, 100)`. `null`, `''` and non-strings are rejected; omitting the field still works.

### Service — `property.service.ts` → `product.service.ts`
- [x] `createProperty` (35–50):
  - add the D-03 price/pricing check
  - the memberStatsEditor key `'memberProperties'` (41) → `'memberProducts'`

  **Done in Step 6 part 8:** the counter key. **Done in Step 6 part 12:** D-03 via `checkPricingRule()`.
- [x] `getProperty` (52–76):
  - `ViewGroup.PROPERTY` (62) → `PRODUCT`
  - `LikeGroup.PROPERTY` (70) → `PRODUCT`
  - `'propertyViews'` → `'productViews'`

  Done in Step 6 part 7 (now `getProduct`). Existing rows are converted by `scripts/migrations/step6-part7-property-to-product.mongosh.js`.
- [x] `updateProperty` (78–101):
  - remove the `SOLD` → `soldAt` branch (87, 93)
  - run D-03 on the **merged** pricing/price, so the existing doc must be loaded first
  - `'memberProperties'` (96) → `'memberProducts'`

  **Done in Step 6 part 5:** the `SOLD` → `soldAt` branch was removed; the counter now changes only on `DELETE`. **Done in Step 6 part 8:** the counter key. **Done in Step 6 part 12:** `shapePricingUpdate()` loads the stored pricing/price, merges the input, runs `checkPricingRule()`, and clears the price (`$unset`) when the final pricing is `FREE` / `CUSTOM` and no price is sent. `updateProductByAdmin` uses the same helper.
- [x] `getProduct` (D-16):
  - `ACTIVE` → everyone
  - `PAUSED` → only the owner (`memberId` matches the caller) or an `ADMIN` caller; everyone else gets `NO_DATA_FOUND`
  - `DELETE` → nobody
  - The current search allows only `ACTIVE` (55).
  - **Done in Step 6 part 14:** `getProduct` loads the product by id and checks it with the new `ProductService.isProductVisible(product, memberId, memberType)`: `ACTIVE` for everyone, `PAUSED` for the owner and `ADMIN` callers, `DELETE` for nobody (admins included; they use `getAllProductsByAdmin`). A hidden product gets `NOT_FOUND` / `NO_DATA_FOUND`, the same as a missing one. The resolver passes `('memberType')`.
- [x] `getProduct` (D-16): record **no view** and don't increment `productViews` when the product is `PAUSED`, even for the owner.
  - **Done in Step 6 part 14:** a view is recorded only when the product is `ACTIVE` and the caller isn't the owner (D-22).
- [x] `updateProduct` (D-16):
  - match `productStatus: { $ne: DELETE }` instead of `ACTIVE` (84), so a paused product can be resumed
  - allowed owner transitions: `ACTIVE ↔ PAUSED`, and `ACTIVE | PAUSED → DELETE`

  **Done in Step 6 part 15:** `updateProduct` and `updateProductByAdmin` share `ProductService.applyProductUpdate()`. It loads the product with `productStatus ≠ DELETE` (a deleted product → `NOT_FOUND` `UPDATE_FAILED`, like a missing one), checks the change with `checkStatusChange()` (the same status is no change; anything outside the D-16 table → `BAD_REQUEST` `INVALID_PRODUCT_STATUS_CHANGE`), and writes with the status it read in the filter, so a concurrent change loses with `NOT_FOUND` `UPDATE_FAILED`. With the current enum every change from `ACTIVE` / `PAUSED` is allowed, so `INVALID_PRODUCT_STATUS_CHANGE` is a guard for future statuses. `shapePricingUpdate()` now takes the loaded document instead of loading it again.
- [x] `product.update.ts` (D-16): **Done in Step 6 part 15** (`@IsEnum(ProductStatus)` + `@ValidateIf`, so `null` is still rejected). replace the temporary `@IsIn([ProductStatus.ACTIVE, ProductStatus.DELETE])` on `ProductUpdate.productStatus` with `@IsEnum(ProductStatus)`, and keep the `@ValidateIf((o) => o.productStatus !== undefined)` (B11). Don't just delete it: `@IsIn` is also what rejects `null` today, so without a replacement `null` passes again. The temporary guard was added in Step 6 part 7 (so the rename to `ProductStatus` did not make `PAUSED` settable before this logic exists). It covers both `updateProduct` and `updateProductByAdmin`.
- [x] `updateProduct` / `updateProductByAdmin` (D-16):
  - `memberProducts` −1 only on a transition to `DELETE` (from `ACTIVE` or `PAUSED`)
  - **no** counter change on pause or unpause

  **Done in Step 6 part 15:** the decrement runs only when the pinned update actually moved the product to `DELETE`, so a second `DELETE` (sequential or concurrent) never decrements twice.
- [x] `updateProductByAdmin` (D-16): match `productStatus ≠ DELETE`, the same as the owner update (257).
  - **Done in Step 6 part 15:** admins make the same status changes as the owner (D-29).
- [ ] `getProperties` / `shapeMatchQuery` (103–164):
  - remove the location/rooms/beds/type/squares/options filters and the `$or` for options
    - **Done in Step 6 part 5.**
  - add category/pricing/tag filters — **Done in Step 6 part 13** (`categoryList`, `pricingList`, `tagList`, shared by the three product lists).
  - text search on `productTitle` (and maybe `productTags`)
  - (bug, fix in its own commit) `text` goes into `new RegExp` unescaped (158). Use the `escapeRegex` helper added in Step 2.5 (S8); the member and board-article cases are already fixed there.
    - **Done in Step 6 part 2:** `escapeRegex(text)`, plus `@MaxLength(searchTextMaxLength)` on `PIsearch.text`, the same as the member and board-article searches. **Still open** in this item: the sub-points not marked done.
  - keep the `productStatus: ACTIVE` match (104) for every caller, including the `memberId` filter used on other members' profiles. Paused products never appear here, not even for the owner (D-16).
- [x] `getCreatorProducts` (D-16): the owner sees `ACTIVE` + `PAUSED` (the current `≠ DELETE` match, 180). Keep it.
  - Checked in Step 6 part 14: the `≠ DELETE` match and `memberId` = caller are unchanged.
- [x] `getFavorities` / `getVisited` (166–172) call `likeService.getFavoriteProperties` / `viewService.getVisitedProperties` (see Step 8). Keep the misspelled operation name `getFavorities` (convention).
  - Done in Step 6 part 7: they call `getFavoriteProducts` / `getVisitedProducts` and return `Products`.
- [x] `getAgentProperties` (174–204) → `getCreatorProducts`.
  - Done in Step 6 part 7.
- [x] `likeTargetProperty` (206–222):
  - `LikeGroup.PROPERTY` (213) → `PRODUCT`
  - `'propertyLikes'` → `'productLikes'`
  - keep the `ACTIVE`-only target check (207). It rejects likes **and** unlikes on `PAUSED` products (D-16).

  Done in Step 6 part 7 (now `likeTargetProduct`); the `ACTIVE` check is unchanged.
- [x] `getAllPropertiesByAdmin` (224–251): `propertyLocationList` filter → category filter. Admins see every status, including `PAUSED` (D-16).
  - **Done in Step 6 part 5:** the location filter was removed. **Done in Step 6 part 13:** the category filter and the other shared filters, applied by the same `shapeMatchQuery` as `getProducts` and `getCreatorProducts`.
- [x] `updatePropertyByAdmin` (253–275): the same `SOLD`/`soldAt` removal, plus `'memberProperties'` (269).
  - **Done in Step 6 part 5:** the `SOLD` / `soldAt` removal. **Done in Step 6 part 8:** the counter key.
- [x] `removePropertyByAdmin` (277–286) (bug, fix in its own commit): `findByIdAndDelete(search)` passes an object as the id. Use `findOneAndDelete(search)`.
  - Fixed in Step 6 part 1. Mongoose cast the object to its `_id` and dropped the `propertyStatus: DELETE` condition, so `ACTIVE` properties were hard-deleted too. Now only a property that is already `DELETE` can be removed.
- [x] (bug, D-22, fix in its own commit) Self-engagement on own products:
  - `getProduct` must not record a view when the caller owns the product (`property.service.ts:61`)
  - `likeTargetProduct` must reject liking your own product (`:206`)

  The profile half is fixed in Step 2.5 (B9).
  - Fixed in Step 6 part 3, on `getProperty` / `likeTargetProperty` before the rename, with the same pattern as B9. The owner's views are not recorded. The owner's like is rejected with `NOT_ALLOWED_REQUEST` after the target lookup, so a missing or non-`ACTIVE` property still returns `NO_DATA_FOUND`. Because likes toggle, the owner can't unlike either.
- [x] `propertyStatsEditor` (288) → `productStatsEditor`. Callers: `comment.service.ts:37`.
  - Done in Step 6 part 7.

### Resolver — `property.resolver.ts` → `product.resolver.ts`
- [x] `@Roles(MemberType.AGENT)` → `CREATOR` on create (26), update (49) and `getAgentProperties` (91).
  - Already `CREATOR` since Step 4.
- [x] Rename the operations (done in Step 6 part 7):
  - `createProperty` → `createProduct`
  - `getProperty` → `getProduct`
  - `updateProperty` → `updateProduct`
  - `getProperties` → `getProducts`
  - `getAgentProperties` → `getCreatorProducts`
  - `likeTargetProperty` → `likeTargetProduct`
  - `getAllPropertiesByAdmin` → `getAllProductsByAdmin`
  - `updatePropertyByAdmin` → `updateProductByAdmin`
  - `removePropertyByAdmin` → `removeProductByAdmin`
- [x] Rename the `@Args('propertyId')` arguments (41, 105, 135) → `'productId'`.
  - Done in Step 6 part 7.
- [x] The admin mutations log `'Query: …'` (127, 136). Fix them to `'Mutation: …'`.
  - Done in Step 6 part 7, while renaming those log lines.

### Config — `api/libs/config.ts`
- [x] `aviableOptions = ['propertyBarter','propertyRent']` (9): remove it (D-10).
  - Done in Step 6 part 5, together with the `options` search filter that used it.
- [x] `aviablePropertySorts` (10–17) → `aviableProductSorts`, with `product*` keys.
  - Done in Step 6 part 7.

### Uploads (moved from Step 3)
- [x] Upload target whitelist `validUploadTargets` (added in Step 2.5, S2) in `api/libs/config.ts`: change `property` → `product`. This changes behaviour (uploads with `target: "property"` are rejected afterwards), so it belongs here and not in Step 3.
  - Done in Step 6 part 10: `['member', 'product', 'article']`.
- [x] Create `uploads/product/` (the folder is local and gitignored, so create it on each machine). Old Nestar images in `uploads/property/` are not migrated (D-13).
  - Done in Step 6 part 10 on this machine, as an empty folder. Nothing was copied from `uploads/property/`, and `productImages` paths in the dev DB were not rewritten: those are Nestar real-estate images and test data (D-13), which the seed script will replace. `uploads/property/` stays on disk for now.
- [x] (bug, separate fix, commit later) Upload folders must be created by the code (mkdir recursive) at startup or before writing, so a fresh server does not fail every upload.
  - Before the fix, `imageUploader` / `imagesUploader` (`member.resolver.ts`) piped into `createWriteStream(url)`, which does not create folders. On a machine without `uploads/<target>/`, every upload to that target failed (`UPLOAD_FAILED`, or a silently skipped image in `imagesUploader`).
  - Fixed after Step 6 part 10: both uploaders call `mkdir(dirname(url), { recursive: true })` right before writing, after the target allow-list and path checks. Doing it before each write (not only at startup) also covers a folder deleted while the server runs.
- [x] (bug) `imagesUploader` hides a failed image. The per-file `catch` only logs `'Error, file missing!'` (it also swallows the `PROVIDE_ALLOWED_FORMAT` error), and the result is `[String!]!`:
  - If the **last** file(s) fail, the array is just shorter, so the image is silently dropped.
  - If an **earlier** file fails, the array has a hole, and GraphQL returns an opaque "Cannot return null for non-nullable field" error.
  - In both cases the client can't tell which file failed, and the files that were written stay on disk as orphans.
  - Fixed with option A, **all-or-nothing** (chosen over per-file results because it needs no API change, and product image sets are used as a whole):
    - All files are processed with `Promise.allSettled`.
    - If any file fails, every file this request wrote (including a partly written one) is deleted. The request then fails with the error of the first failing file in upload order, naming it, e.g. `Please provide jpg, jpeg or png images! (file 2: c.gif)` (400) or `Upload failed! (file 3: big.png)` (500).
    - Writing uses `stream/promises` `pipeline` instead of `pipe`. Before, a read-stream error (e.g. a file over the 15 MB limit) was not forwarded, so the request never finished.
    - The return type stays `[String!]!`; on success the URLs are in upload order.
    - Checked with a direct call of the resolver method in a scratch folder: all valid; a bad MIME type in file 2; a read error in file 3; target `property`. After each failure, no files were left.
- [x] (bug) `imageUploader` (single file) has the same stream handling: `pipe` doesn't forward read-stream errors (a file over the size limit makes the request hang), a write error rejects with `false` instead of an exception, and a partly written file is not removed. Fix it the same way (`pipeline`, remove the file on failure) in its own commit.
  - Fixed in the same way as `imagesUploader`:
    - writing uses `stream/promises` `pipeline`;
    - any read or write error removes the partly written file and throws `InternalServerErrorException(UPLOAD_FAILED)`;
    - the format and target checks are unchanged.
  - Checked with a direct call of the resolver method in a scratch folder: a valid file with the folder missing; a read error (simulated size limit), which now fails at once with no file left; a bad MIME type; target `property`.

---

## Step 7 — Brief (new module)

- [x] `api/schemas/Brief.model.ts`:
  - fields as in the ER doc, with `collection: 'briefs'` and `briefStatus` default `OPEN`
  - indexes `{ memberId: 1, briefStatus: 1 }` and `{ briefCategory: 1, briefStatus: 1, createdAt: -1 }`

  **Done in Step 7 part 2.** No unique title index (the ER doc suggests none). D-04/D-05 are not in the schema; comments point to `BriefService`.
- [x] `api/libs/dto/brief/brief.ts`: `Brief` and `Briefs { list, metaCounter }`, plus `memberData` from aggregation.
  - **Done in Step 7 part 2.** `briefBudget`, `briefDeadline`, `closedAt` and `deletedAt` are nullable; no `meLiked`.
- [x] `api/libs/dto/brief/brief.input.ts`:
  - `BriefInput`: `briefBudget` optional with `@Min` > 0 (D-04); `briefDeadline` optional (D-05, checked in the service)
  - `BriefsInquiry`: category, status and text search; the budget sort must put empty budgets last (D-04)
  - `MyBriefsInquiry`
  - `AllBriefsInquiry`

  **Done in Step 7 part 2:** `BriefInput`. Title 3–100 and content 20–3000 characters (`briefTitle*Length` / `briefContent*Length` in `config.ts`). `briefBudget` is `@IsPositive` with the `INVALID_BUDGET` message (instead of `@Min`, which allows 0). `briefDeadline` is `@IsDate`; the future check is in the service. **Done in Step 7 part 3:** `BriefsInquiry` and `MyBriefsInquiry`, with the shared abstract `BriefFilters` (`categoryList` `@IsEnum each` + `@ArrayMaxSize`, `text` `@MaxLength(searchTextMaxLength)`, matched against `briefTitle`). `BISearch` adds `memberId` (`@IsMongoId`) and `briefStatus`; `MBISearch` adds `briefStatus`. `search` is `@ValidateNested` + `@Type` (B16), `sort` `@IsIn(aviableBriefSorts)`. **Done in Step 7 part 4:** `AllBriefsInquiry`; `ALBISearch` adds `briefStatus` (any status, `DELETE` included) and `memberId` (`@IsMongoId`) to `BriefFilters`. No `periodsRange`: the product one has no validation rules, so it is left out until it gets them.
- [x] `api/libs/dto/brief/brief.update.ts`: `BriefUpdate`, which requires `_id`.
  - **Done in Step 7 part 2.** `_id` is `@IsMongoId` (B16). Category, status, title and content use `@ValidateIf` and reject `null` (B11). `briefBudget` and `briefDeadline` keep `@IsOptional`: `null` clears them.
- [x] `api/components/brief/brief.service.ts`:
  - create: D-04/D-05 checks; `memberBriefs` +1
  - get: `ViewGroup.BRIEF` view counting with the `briefViews` counter
  - update: D-05 check on update; `CLOSED` sets `closedAt`; `DELETE` sets `deletedAt` and `memberBriefs` −1
  - `getBriefs`, `getMyBriefs`, `briefStatsEditor`
  - admin: `getAllBriefsByAdmin`, `updateBriefByAdmin`, `removeBriefByAdmin`

  **Done in Step 7 part 2:** `createBrief`, `getBrief`, `updateBrief`, `briefStatsEditor` and `isBriefVisible`.
  - `getBrief` follows D-30: `OPEN` and `CLOSED` are visible to everyone; a `DELETE` or missing brief → `NOT_FOUND` / `NO_DATA_FOUND`. A view is recorded only on an `OPEN` brief by a logged-in non-owner.
  - `updateBrief` uses the shared `applyBriefUpdate`: it loads with `≠ DELETE`, checks the D-30 transition table in `checkStatusChange` (`INVALID_BRIEF_STATUS_CHANGE`), runs the D-31 deadline check (when sent, and on reopen against the final deadline), and does a compare-and-set write. `CLOSED` sets `closedAt`, reopen unsets it, `DELETE` sets `deletedAt` and `memberBriefs` −1. A `null` budget or deadline is `$unset`.
  - `BRIEF_ALREADY_CLOSED` was removed (D-30: the same status is no change).

  **Done in Step 7 part 3:** `getBriefs` and `getMyBriefs` (D-30). Public list: `OPEN` by default, `search.briefStatus` may ask for `CLOSED`; owner list: `OPEN` + `CLOSED` by default. `DELETE` in either → `BadRequestException(NO_DATA_FOUND)`, as in `getCreatorProducts`. The status filter is in `$match` before `$facet`, so `metaCounter` is right. `shapeSortStages` sorts by `{ [sort]: direction, _id: -1 }`; for `briefBudget` / `briefDeadline`, briefs without the value come last in both directions (D-04).

  **Done in Step 7 part 4:** `getAllBriefsByAdmin` (every status, or one via `search.briefStatus`), `updateBriefByAdmin` (the shared `applyBriefUpdate` with `{ _id }`: same transition table, D-31 deadline rule, compare-and-set and `memberBriefs` −1 on `DELETE` as the owner, D-30) and `removeBriefByAdmin` (`findOneAndDelete({ _id, briefStatus: DELETE })`, anything else → `NotFoundException(REMOVE_FAILED)`, no counter change, D-28 principle).
- [x] `api/components/brief/brief.resolver.ts`:
  - `@Roles(MemberType.USER)` on create/update/close/delete (ER rule 2)
  - `WithoutGuard` on reads
  - admin section

  **Done in Step 7 part 2:** `createBrief` and `updateBrief` (`@Roles(USER)`), `getBrief` (`WithoutGuard`). **Done in Step 7 part 3:** `getBriefs` (`WithoutGuard`) and `getMyBriefs` (`@Roles(USER)`). **Done in Step 7 part 4:** the `/** ADMIN */` section, all `@Roles(ADMIN)`.
- [x] `api/components/brief/brief.module.ts`: import Auth, Member and View, then register it in `api/components/components.module.ts`.
  - **Done in Step 7 part 2.**
- [x] `api/libs/config.ts`: add `aviableBriefSorts` (`createdAt`, `updatedAt`, `briefViews`, `briefBudget`, `briefDeadline`).
  - **Done in Step 7 part 3.**
- [x] Briefs have no likes (no `briefLikes`, and `LikeGroup` has no `BRIEF`), so there is no `likeTargetBrief` and no `meLiked`.
  - **Done in Step 7 part 2.**
- [x] Seed (`scripts/seed/`): add briefs by the seed users through `BriefService` (`OPEN`, `CLOSED` and `DELETE`, with and without budget/deadline). Add `briefs` to the seed cleanup, plus brief views and comments, which use `briefViews` / `briefComments`, to its counter fix-ups.
  - **Done in Step 7 part 5:**
    - 8 briefs by `seed_ana`, `seed_ben` and `seed_cara` in 7 categories, created with `createBrief` (after checking `BriefInput`): 5 `OPEN`, 2 `CLOSED` and 1 `DELETE`, the last two set through the owner's `updateBrief` (D-30). They cover all four budget/deadline combinations; deadlines are days after the seed run, so they are always in the future (D-05).
    - The seed creators view `OPEN` briefs through `getBrief`, so `briefViews` and the `views` rows come from the service.
    - `removeSeedData` deletes seed briefs and every view or comment on them. A seed member's view or comment on a manual brief lowers that brief's `briefViews` / `briefComments`. `memberBriefs` needs no fix-up: seed briefs belong only to seed members, who are deleted.
    - The summary prints the briefs by status.
    - No brief comments are seeded yet: `createComment` has no `BRIEF` case until Step 8. Notifications are not cleaned up by `briefId` yet (see Step 8 → Notification).
  - **Done in Step 8 part 4:** 6 brief comments through `createComment` (briefs 0, 2, 4 and 6), incl. two answers by the brief's owner (public Q&A). All briefs are created `OPEN`; the `CLOSED` / `DELETE` updates now run after the comments, so the `CLOSED` briefs 4 and 6 keep readable comments (D-30). `briefComments` comes from the service; the cleanup fix-up already handled `BRIEF`. Notifications are also deleted by `briefId`.

---

## Step 8 — Dependent modules (like, view, comment, notification, others)

### Like
- `Like.model.ts` uses the wrong enum (`ViewGroup`): fixed in Step 2.5 (B3).
- [x] `api/schemas/Like.model.ts:26`: the unique index `{ memberId, likeRefId }` is kept; the ER doc now matches (D-18). No code change.
- [x] `api/components/like/like.service.ts` (Done in Step 6 part 7):
  - `getFavoriteProperties` (46–83) → `getFavoriteProducts`
  - `LikeGroup.PROPERTY` (48)
  - `$lookup from: 'properties'` (56) → `'products'`
  - alias `favoriteProperty` (59, 62, 69, 80) → `favoriteProduct`
  - return type `Properties`
  - imports `OrdinaryInquiry` / `Properties` from the property DTO (8–9)
- [x] Favorites `ACTIVE` filter (added in Step 2.5, B4): rename it to `'favoriteProduct.productStatus': ProductStatus.ACTIVE`, keeping it before `$facet`. This also hides `PAUSED` products (D-16).
- [x] `api/libs/config.ts:132–139`: `lookupFavorite` uses `favoriteProperty.memberId` / `favoriteProperty.memberData` → `favoriteProduct.*`.

### View
- [x] `api/schemas/View.model.ts:26`: the unique index `{ memberId, viewRefId }` is kept; the ER doc now matches (D-18). No code change.
- [x] `api/components/view/view.service.ts` (Done in Step 6 part 7):
  - `getVisitedProperties` (30–65) → `getVisitedProducts`
  - `ViewGroup.PROPERTY` (32)
  - `from: 'properties'` (40)
  - alias `visitedProperty` (43, 46, 53, 62) → `visitedProduct`
  - imports (6, 8)
- [x] Visited `ACTIVE` filter (added in Step 2.5, B5): rename it to `'visitedProduct.productStatus': ProductStatus.ACTIVE`, keeping it before `$facet` (D-16).
- [x] `api/libs/config.ts:141–148`: `lookupVisit` uses `visitedProperty.*` → `visitedProduct.*`.

### Comment
- [x] `api/components/comment/comment.service.ts`:
  - `PropertyService` import and injection (10, 20)
  - `case CommentGroup.PROPERTY` → `propertyStatsEditor('propertyComments')` (36–42) becomes `PRODUCT` → `productStatsEditor('productComments')`
  - add `case CommentGroup.BRIEF` → `briefStatsEditor('briefComments')`

  **Done in Step 6 part 7:** the `PropertyService` and `PRODUCT` / `productStatsEditor('productComments')` renames. **Done in Step 8 part 1:** the `BRIEF` case, `briefStatsEditor('briefComments')` +1.
- [x] `api/components/comment/comment.module.ts:10,24`: `PropertyModule` → `ProductModule`, and add `BriefModule`.
  - **Done in Step 6 part 7:** `ProductModule` and the `'Product'` model. **Done in Step 8 part 1:** `BriefModule` and the `'Brief'` model.
- `MEMBER` comment counter on the author: fixed in Step 2.5 (B6).
- [x] `createComment` target check (added in Step 2.5, B7 for `PROPERTY`/`ARTICLE`/`MEMBER`):
  - rename the `PROPERTY` case to `PRODUCT`; the target must be `ACTIVE`, so comments on `PAUSED` products are rejected (D-16)
  - add `BRIEF` (the target must be `OPEN`: no new comments on `CLOSED` briefs, D-30)

  **Done in Step 6 part 7:** the `PRODUCT` case (still `ACTIVE` only). **Done in Step 8 part 1:** `BRIEF`, `exists({ _id, briefStatus: OPEN })`; a `CLOSED`, deleted or missing brief → `NOT_FOUND` / `NO_DATA_FOUND`. Any logged-in member may comment, the brief's owner included (public Q&A).
- [x] `getComments` (D-16, child records inherit the parent's visibility): for a `PRODUCT` target, load the product first.
  - `ACTIVE` → return comments to everyone
  - `PAUSED` → return comments only if the caller is the owner or an `ADMIN`
  - otherwise (paused for other callers, `DELETE`, or missing) → throw `NO_DATA_FOUND`

  This requires:
  - `comment.input.ts:27–31`: add a required `commentGroup` to `CISearch` (a GraphQL API change; add it to the Step 12 table)
  - `comment.resolver.ts:41–50`: pass the caller's `memberType` (or the whole `authMember`) to the service, not only `_id`

  **Done in Step 6 part 14:** `CISearch.commentGroup` (required). For `PRODUCT`, `getComments` loads the product and uses `isProductVisible`; a missing, deleted or hidden product → `NOT_FOUND` / `NO_DATA_FOUND`. The `$match` also filters by `commentGroup`. `BRIEF` → `BAD_REQUEST` until Step 7. The resolver passes `('memberType')`.
- [x] Make the `getComments` target checks consistent for `ARTICLE` and `MEMBER` (decided in Step 6 part 14 to leave them for now): today a missing or deleted article or member still returns an empty list, while `PRODUCT` returns `NO_DATA_FOUND`. Add the `BRIEF` check in Step 8: `isBriefVisible` (D-30) replaces the "until Step 7" `BAD_REQUEST`, so comments of `OPEN` and `CLOSED` briefs are readable, and a `DELETE` or missing brief → `NO_DATA_FOUND`.
  - **Done in Step 8 part 1:** the `BRIEF` check. `getComments` loads the brief (`briefStatus` only) and uses `isBriefVisible`; a deleted or missing brief → `NOT_FOUND` / `NO_DATA_FOUND`, for guests, owner and admins alike. The "until Step 7" rejection and its comments are removed.
  - **Done in Step 8 part 2:** `ARTICLE` and `MEMBER`. New helpers `isBoardArticleVisible` (`BoardArticleService`, `ACTIVE` only, as `getBoardArticle`) and `isMemberVisible` (`MemberService`, `ACTIVE` or `BLOCK`, as `getMember`); the D-16 principle covers them, no new decision. `getComments` checks every group in one private `isCommentTargetVisible`; a missing or hidden target → `NOT_FOUND` / `NO_DATA_FOUND`. Comments of a blocked member stay readable. `getBoardArticle` and `getMember` keep their own status filter in the query (same rule, not refactored here).

### Notification (schema only; no module yet)
- [x] `api/schemas/Notification.model.ts`:
  - `propertyId` with `ref: 'Property'` (45–48) → `productId` with `ref: 'Product'`
  - add `briefId` with `ref: 'Brief'`

  **Done in Step 6 part 7:** `productId` (existing documents are renamed by the migration script). **Done in Step 8 part 3:** `briefId` (`ObjectId`, `ref: 'Brief'`, optional, as in the ER doc). No index (the ER doc suggests none) and no migration (a new optional field). No code writes notifications yet (there is no notification module), so nothing sets `briefId`; a future module must set it for `NotificationGroup.BRIEF` and follow `isBriefVisible` when reading (D-16 principle, D-30). Not in the GraphQL schema: no client-visible change.
- [x] Seed cleanup (`scripts/seed/seed.ts`, `removeSeedData`): once `briefId` exists, add `{ briefId: { $in: briefIds } }` to the notifications `$or`, next to `productId` and `articleId`. Until then, notifications are deleted only by author, receiver, product or article.
  - **Done in Step 8 part 4.**
- [x] `Notification.model.ts:29–31`: `notificationDesc` stays optional; the ER doc now matches (D-18). No code change.
- [ ] `NotificationGroup` is covered in Step 4.

### Board article, follow, notice
- Board-article `meLiked` lookup: fixed in Step 2.5 (B8).
- [ ] Board articles, follows and notices (`api/schemas/Notice.model.ts`) have no Property dependency and need no change. Some Uzbek comments in `follow.service.ts` (78, 86, 111) mention "agent" in the realtor sense. Leave them as they are (convention).

### Socket (D-19: kept, partly superseding D-08)
- [x] Keep `api/socket/socket.gateway.ts` / `socket.module.ts` (registered in `api/app.module.ts:12,41`, WS adapter in `api/main.ts:7,20`) as the community chat (D-19).
- D-19 conditions 1, 2, 3, 4 and 7 (public fields only, authenticated senders, validation, rate limit, status on connection) are security fixes on surviving code, so they're fixed in Step 2.5 (S3–S7).
- [ ] After Step 4/5, check that the public chat member still has exactly `{ _id, memberNick, memberImage, memberType }`, and that the new `memberEmail` / `memberWhatsapp` fields are not added to it.
- [ ] Never log the socket connection URL (D-19, accepted risk: the token is in `?token=`). Keep `socket.gateway.ts:46` parse-only. Don't add the URL or the token to any log line. When deploying, check that the reverse proxy's access logs exclude the query string for the socket endpoint.

---

## Step 9 — Contact visibility (D-07)

> **Depends on S9** (slim JWT, Step 2.5). Do not start this step until S9 is done. Once the contacts are GraphQL fields, every path outside GraphQL that could leak them must already be closed.
> Moved here from Step 5. Since Step 5, `memberEmail` / `memberWhatsapp` are stored in the schema and accepted as validated, write-only inputs (`MemberUpdate`, `MemberUpdateByAdmin`). They are plain TS properties without `@Field` on `Member`, so no query returns them yet.

### Goal
- [ ] Add `memberEmail` and `memberWhatsapp` to the GraphQL `Member` type as `@Field(() => String, { nullable: true })` (`api/libs/dto/member/member.ts`). Remove the "no `@Field` until D-07" comment.
- [ ] A request without a valid token (a guest) gets `null` for both fields **everywhere a `Member` is returned**. A logged-in member gets the stored value, or `null` if it isn't set.

### Approach
- [ ] Record the chosen approach in `docs/decisions.md` as a **Proposed** decision before implementing it. D-07 says the approach is chosen in this step.
- **Preferred: one field-level check**, so the rule lives in one place and is not repeated in every query.
  - Example: a `@ResolveField` for each contact field on a `@Resolver(() => Member)` class. GraphQL runs a field resolver for every `Member` object in a response, however that object was loaded: `findOne`, a list `$facet`, or a `$lookup` `memberData`. Existing queries need no change, and new queries are covered automatically.
  - Alternative, if field resolvers turn out impractical: a single serializer or interceptor that walks the response and sets the fields to `null` for guests. This is still one place.
  - **Not acceptable:** hiding the fields per query (a `$project` in each service or lookup). It is easy to miss one path, and D-07 requires the rule to be enforced in the API.
- **Auth inside the field check:**
  - The route guards don't cover it. They put `authMember` on `req.body` only for guarded operations, and `signup` / `login` have no guard.
  - Read the `Authorization` header from the GraphQL context request and verify it with `AuthService.verifyToken`.
  - Verify **once per request** and cache the result on the request. Otherwise a list of 50 members verifies the token 100 times.
  - A missing, invalid or expired token means a guest (`null`), never an error.
- **Open questions** (answer them in the same decision; answered in **D-23**: only `ACTIVE` members see contacts, and `signup` / `login` return `null`):
  - **Blocked or deleted members:** is a valid token whose member is now `BLOCK` / `DELETE` "logged in"? After S9 the token has no `memberStatus`. Options: treat it as logged in (as the guards do today), or load the status once per request.
  - **Own data in `signup` / `login` responses:** the request has no token yet, so a token-based check returns `null` for the member's own contacts. Accept this (the client calls `getMember` afterwards), or treat the returned member as the caller.

### Paths that must return `null` to guests
The field-level check covers all of them automatically. Keep the list as the verification checklist; the Step 5 audit listed them first.
- [ ] `getMember` (`member.service.ts:87`), including `getMember(null, …)` embedded as `memberData` in `getBoardArticle` and `getProperty` (→ `getProduct`, Step 6). `follow.service.ts:28,53` also calls `getMember(null, …)`, but only as an existence check; the result is not returned.
- [ ] `Members.list`: `getCreators`, and `getAllMembersByAdmin` (admins are logged in, so they see contacts).
- [ ] Member-returning mutations: `signup`, `login`, `updateMember`, `likeTargetMember`, `updateMemberByAdmin`.
- [ ] Every `$lookup` in `api/libs/config.ts`:
  - `lookupMember` → `memberData` in `getBoardArticles`, `getAllBoardArticlesByAdmin`, `getComments`, and the property (product, Step 6) and brief (Step 7) lists
  - `lookupFollowingData` / `lookupFollowerData` → `followingData` / `followerData` in `getMemberFollowings` / `getMemberFollowers`
  - `lookupFavorite` / `lookupVisit` → `favoriteProduct.memberData` / `visitedProduct.memberData` in `getFavorities` / `getVisited` (renamed in Step 8)
- [ ] Output types that embed a `Member`, so the check is visible in the schema: `BoardArticle.memberData`, `Comment.memberData`, `Follower.followerData`, `Following.followingData`, `Property.memberData` (→ `Product.memberData`, Step 6), `Brief.memberData` (Step 7).

### Outside GraphQL
- [ ] JWT: covered by S9 (the payload is only `_id`, `memberType`, `memberNick`).
- [ ] Socket chat: still sends only `{ _id, memberNick, memberImage, memberType }` (S3; also listed in Step 8 → Socket).

### Verify
- Give member A an email and a WhatsApp number. Then:
  - a guest calls `getMember(A)` → both `null`
  - member B (logged in) calls `getMember(A)` → the stored values
  - an invalid or expired token → both `null` (guest), and no error
  - block member B in Compass (`memberStatus: "BLOCK"`), then call `getMember(A)` with B's token → both `null`; set B back to `ACTIVE` → the stored values again (D-23)
- As a guest, every path above that embeds A (`getCreators`, `getBoardArticles`, `getComments`, `getMemberFollowers` / `getMemberFollowings`, and later products, briefs, favorites and visited) → both `null`.
- The schema shows both fields as nullable `String` on `Member`.
- A list request verifies the token only once (check with a log line or a counter during the test).

---

## Step 10 — Batch (`apps/nestar-batch/`)

- **Briefs are not ranked** (decided in Step 10 planning): no `briefRank`, no brief job; the ER doc has no rank field for briefs.
- [x] **Manual run (Step 10 part 1):** `npm run batch:run -- rollback | products | creators | all` (`scripts/run-batch.ts`, dev only) runs a job once without the scheduler and prints the counts and the top 5 products and creators. The models and `BatchService` moved to `BatchJobsModule`, which `AgentsHubBatchModule` imports; the jobs now return their counts (the crons ignore them).
- [x] `batch/batch.module.ts:9,16`: imports `PropertySchema` from `../../nestar-api/src/schemas/Property.model` and registers it as `'Property'` → `ProductSchema` / `'Product'`.
- [x] `batch/batch.service.ts`:
  - imports `Property` / `PropertyStatus` (3, 6)
  - `@InjectModel('Property') propertyModel` (12) → `productModel`

  Done in Step 6 part 7 (both items above).
- [x] `batchRollback` (15–36):
  - `propertyStatus: ACTIVE` / `propertyRank` (19, 21) → `product*`
  - reset `productRank` for all non-deleted products (`productStatus ≠ DELETE`), not only `ACTIVE`, so a product that is reactivated doesn't keep a stale rank (D-16)
  - `memberType: MemberType.AGENT` (29) → `CREATOR`

  **Done in Step 6 part 7:** the `product*` field rename (still `ACTIVE` only). `CREATOR` has been in place since Step 4. **Still open:** the `≠ DELETE` reset (D-16). Left for Step 10 (decided in Step 6 part 14): until then a reactivated product keeps its pre-pause `productRank` until the next rollback. **Done in Step 10 part 2:** the reset matches `productStatus: { $ne: DELETE }`, so `PAUSED` products are reset too.
- [x] `batchProperties` (38–53) → `batchProducts`. The rank becomes `productLikes*2 + productViews*1` (line 48: rename the fields only; weights unchanged). Comments are never used (D-17).
  - keep ranking only `ACTIVE` products (41). Paused products get no rank (D-16).

  Done in Step 6 part 7 (rename only; formula and `ACTIVE` filter unchanged).
- [x] `batchAgents` (55–71) → `batchCreators`:
  - `memberType: AGENT` (58)
  - formula (65–66) `memberProperties*5 + memberArticles*3 + memberLikes*2 + memberViews*1` → **`memberLikes*2 + memberViews*1`** (D-22). Drop `memberProperties`/`memberProducts` and `memberArticles` from both the formula and the destructuring at line 65. The creator's own post counts are not a ranking signal.
  - Step 6 part 8 renamed `memberProperties` → `memberProducts` in the current formula (`memberProducts*5 + …`, weights unchanged). The D-22 change above is still open. **Done in Step 10 part 3:** `batchCreators` uses `memberLikes*2 + memberViews*1`; `memberProducts` and `memberArticles` are no longer read.
- Self-engagement in rankings (D-22): the profile half is fixed in Step 2.5 (B9), and the product half in Step 6 (its own commit).
- [x] `batch/batch.controller.ts`:
  - `BATCH_TOP_PROPERTIES` / `BATCH_TOP_AGENTS` (4, 35, 46)
  - `batchTopProperties` / `batchTopAgents` (36, 47)
  - logger contexts (38, 49)
  - the commented-out nightly job (62–73) calls `batchProperties` / `batchAgents`

  **Done in Step 6 part 7:** `BATCH_TOP_PRODUCTS`, `batchTopProducts`, its logger context and `batchProducts` in the nightly job. **Still open:** the agents → creators names. **Done in Step 10 part 3:** `BATCH_TOP_CREATORS` and `batchCreators`. The three crons (01:00:00, 01:00:20, 01:00:40) are replaced by one `BATCH_NIGHTLY_JOB` at 01:00:00 (`batchNightly`) that awaits rollback → products → creators in order and stops at the first failed step; the step names are kept as logger contexts (passed per call instead of mutating `logger.context`). The unused `Interval` import and its commented-out example are removed.
- [x] `batch/batch.controller.ts:8`: `new Logger('BatchController.name')` is a string literal, not `BatchController.name`. (cosmetic) **Done in Step 10 part 3.**
- [x] `batch/libs/config.ts:6–7`: `BATCH_TOP_PROPERTIES` → `BATCH_TOP_PRODUCTS` and `BATCH_TOP_AGENTS` → `BATCH_TOP_CREATORS`.
  - **Done in Step 6 part 7:** `BATCH_TOP_PRODUCTS`. **Still open:** `BATCH_TOP_CREATORS`. **Done in Step 10 part 3:** `BATCH_TOP_CREATORS`, plus the new `BATCH_NIGHTLY_JOB`.
- [x] `batch/batch.service.ts:74`: hello string (see Step 3). Already `'Hello to AgentsHub BATCH server!'` (checked in Step 10 part 1).
- [x] `apps/nestar-batch/test/app.e2e-spec.ts:4,11` (bug, fix in its own commit; it stays here because steps 3 and 10 change both the module class name and the hello string it asserts): imports `NestarBatchModule`, which doesn't exist (the class is `BatchModule`). Under D-21 the class may become `AgentsHubBatchModule`; either way, the spec must import the class's actual name. It also expects `'Hello World!'` (19). The spec can't compile.
  **Done in Step 10 part 4:** the import was already `AgentsHubBatchModule` (Step 3). Also fixed: the assertion now expects `'Hello to AgentsHub BATCH server!'`; `import request from 'supertest'` (the namespace import is not callable under `esModuleInterop`, TS2349); `afterEach` closes the app so Jest exits; and `jest-util` is a devDependency, because ts-jest 29.4 requires it but lists it only as an optional peer, so no Jest run could start (`Cannot find module 'jest-util'`). The lock file change only hoists existing packages; no version changed. The spec boots the real module, so it needs `.env` and the dev MongoDB. **Since Step 11 part 6:** it runs on the in-memory MongoDB of the e2e setup (D-32), with a check that the connection is local; no `.env` or dev database needed.
- [x] Ranking rollback only resets members with `memberStatus: ACTIVE`. Blocked or deleted creators keep a stale `memberRank`. (minor) **Done in Step 10 part 2:** the rollback resets every `CREATOR`, whatever its status; ranking still covers only `ACTIVE` creators.

---

## Step 11 — Automated tests

**Goal:** protect the business rules settled in Steps 2.5–10, not 100% coverage. Every spec names the rule it protects (`D-xx`, `Bxx`, `Sxx`).

### Setup

- **Unit tests** (`npm test`): Jest config in the `jest` key of `package.json` (`rootDir: apps`, `*.spec.ts`, ts-jest). Specs sit next to the code. No database and no `.env`: services get fake models from `apps/agentshub-api/test/utils/mock-model.ts`; DTOs are validated like the global `ValidationPipe` (`test/utils/validate-dto.ts`); `test/utils/http-error.ts` checks exception class and message.
  - `uuid` 14 ships only ES modules, which Jest's CommonJS runtime can't load. Both Jest configs map `uuid` to `test/utils/uuid.ts` (`crypto.randomUUID()`); the code only uses `v4()` for upload file names.
- **E2E tests** (`npm run test:e2e`, `npm run test:e2e:batch`): a throwaway in-memory MongoDB per run, with two localhost checks (D-32). The app is built with `configureApp(app)` (`api/app.setup.ts`), the same pipeline as `main.ts`.

### Parts and commits

| Part | Commit | Tests | Content |
|---|---|---|---|
| 1 | `3190a4b` | 33 | Jest setup, `mock-model`, specs for `libs/utils` (S12, S15, B13, B15), `libs/config` (S2, S8) and `ObjectIdPipe` (B18) |
| 2 | `2e9176e` | +237 | DTO validation: D-14, D-25, D-26, B2, B11, B16, B18, product and brief field rules |
| 3 | `39da8cc` | +85 | `ProductService`: D-03 (create and the final pricing/price combination on update), D-16 / D-29 transitions, compare-and-set, `memberProducts`, visibility, views and likes (D-22), lists, admin remove |
| B20 | `3788666` | +4 | fix found in part 3 (see B20) |
| 4 | `dd09a31` | +76 | `BriefService` with a frozen clock: D-04, D-05 / D-31, D-30 transitions, compare-and-set, `memberBriefs`, visibility, views, lists, admin remove |
| 5 | `a14d64f` | +99 | `CommentService` (B6, B7, B19, read visibility with the real visibility methods), `AuthService` (S9, B17), the three guards, `MemberService` (D-27, D-24, S14, B10, B9), batch ranking (D-16, D-17, D-22) |
| B21 | `d9b15f5` | +3 | fix found in part 5 (see B21), plus a scan of every resolver for `RolesGuard` without `@Roles` |
| — | `30c5a57` | — | refactor: `configureApp(app)` out of `main.ts`; boot check before/after showed identical logs |
| 6 | `8fadb50` | 28 + 1 | E2E: in-memory MongoDB (D-32), API smoke suite, batch e2e moved off the dev database |
| 7 | (this commit) | — | docs: D-32, `CLAUDE.md`, `README.md`, this section |

Totals: **537 unit tests** in 17 suites (about 15 s), **28 API e2e tests** (about 10 s), **1 batch e2e test**.

### How the tests were checked

- Every part broke its rules on purpose (e.g. dropping a compare-and-set pin, allowing price `0`, counting the owner's views, skipping the reopen deadline check, removing a `BLOCK` check) and confirmed that tests failed, then restored the code.
- The B20 and B21 tests were run against the old code first: they failed there and pass with the fix.
- The e2e safety check was tested with a non-local Atlas-style URI: the suite refused before importing the app and ran 0 tests.

### Found while testing

- **Bugs, fixed in their own commits:** B20 (counter failure after a create reported as `CREATE_FAILED`), B21 (`RolesGuard` failed open without `@Roles`).
- **Added to Step 13:** the 42 existing lint problems; `@IsEnum` on the create inputs' enum fields; tag length checked before trimming; an outdated `memberEmail` comment; chat gateway specs (out of Step 11 by owner decision).

### Not covered (on purpose, for now)

- The chat gateway (Step 13 item).
- `LikeService`, `ViewService`, `FollowService` and `BoardArticleService` have no unit specs of their own; their rules are reached through the product, member and comment specs (B4 / B5 favorites and visited filters, B8 `meLiked` and follow counters are not tested yet).
- Image uploads (S2 is covered only through `getUploadPath`), and `formatError` beyond the codes the e2e suite asserts.
- `npm run seed`, `create-admin` and `batch:run` scripts.

---

## Step 12 — Frontend

- [ ] **There is no frontend code in this repo.** No `apps/*` web app, no `pages/`, and no Next/React files were found. The frontend lives in a separate repo, so audit it separately.
- [ ] Use this list of GraphQL contract changes from Steps 4–8 when converting the frontend:

  | Nestar | AgentsHub |
  |---|---|
  | `MemberType.AGENT` | `CREATOR` |
  | `Member.memberProperties`, `memberAddress` | `memberProducts`, plus new `memberBriefs`, `memberEmail`, `memberWhatsapp` (`null` for guests) |
  | Error responses: validation failures returned only `"Bad Request Exception"` | Since B14: `errors[0].message` is always a string. For validation failures (`extensions.code: BAD_REQUEST`) it holds all messages joined with `"; "`, and `extensions.validationErrors` holds them as an array (one entry per failed rule, e.g. `["Password must be at least 8 characters!", "Phone number must be in international format, …"]`) to show next to the fields. Other errors have only `extensions.code`. Sensitive values in messages are shown as `"***"` (S15) |
  | Update inputs accepted `null` for required fields and stored it | Since B11: `null` is a validation error (`BAD_REQUEST`) for `memberNick`, `memberPhone`, `memberStatus` (admin), `articleTitle`, `articleContent`, `articleStatus`, `commentContent`, `commentStatus`, `productStatus` and (until Step 6 part 12) `productPrice`. **Leave a field out to keep it unchanged; don't send `null`.** `null` still clears the optional fields: `memberFullName`, `memberDesc`, `memberEmail`, `memberWhatsapp`, `articleImage`, `productDemoUrl`, and since Step 6 part 12 `productPrice` (see the D-03 row) |
  | Passwords 5–12 characters everywhere | Since S13 (D-26): `signup` and `changePassword.newPassword` need at least 8 characters and at most 72 bytes (UTF-8), with no composition rules; errors `PASSWORD_TOO_SHORT` / `PASSWORD_TOO_LONG`. `login` and `changePassword.currentPassword` only need a non-empty value, so existing passwords keep working |
  | `memberPhone`: any non-empty string | Since B12 (D-25): E.164 only (`+`, country code, digits, 8–15 digits, e.g. `+998901234567`) in `signup`, `updateMember` and `updateMemberByAdmin`; error `INVALID_PHONE`. No spaces or dashes; the API doesn't reformat. Same rule as `memberWhatsapp` |
  | `updateMember` / `updateMemberByAdmin` with `memberPassword` | removed (S11, D-24): sending it fails GraphQL validation. New `changePassword(input: { currentPassword, newPassword }): Boolean!` for the logged-in member; errors `WRONG_PASSWORD`, `SAME_PASSWORD`, and `NOT_AUTHENTICATED` for a blocked or deleted member. Admins can't set passwords. Existing tokens stay valid after a change |
  | `getAgents(AgentsInquiry)`, search input type `AISearch` | `getCreators(CreatorsInquiry)`, search input type `CRISearch` (`text` only since B16; `memberStatus` / `memberType` were removed because `getCreators` ignored them) |
  | `Property`, `Properties` types | `Product`, `Products` |
  | `Property.property*` fields (`propertyStatus`, `propertyTitle`, `propertyPrice`, `propertyViews`, `propertyLikes`, `propertyComments`, `propertyRank`, `propertyImages`, `propertyDesc`) | `product*` (same fields; also inside `getFavorities` / `getVisited`) |
  | `createProperty`, `getProperty(propertyId)`, `updateProperty`, `getProperties`, `getAgentProperties`, `likeTargetProperty(propertyId)` | `createProduct`, `getProduct(productId)`, `updateProduct`, `getProducts`, `getCreatorProducts`, `likeTargetProduct(productId)` |
  | Input types `PropertyInput`, `PropertyUpdate`, `PropertiesInquiry`, `AgentPropertiesInquiry` (search `APISearch`), `AllPropertiesInquiry` | `ProductInput`, `ProductUpdate`, `ProductsInquiry`, `CreatorProductsInquiry` (search `CPISearch`), `AllProductsInquiry`. `PIsearch` / `ALPISearch` keep their names. Input fields `property*` → `product*`, including `search.propertyStatus` → `search.productStatus` |
  | `sort` values `propertyLikes`, `propertyViews`, `propertyRank`, `propertyPrice` | `productLikes`, `productViews`, `productRank`, `productPrice` (old values are rejected) |
  | `getAllPropertiesByAdmin`, `updatePropertyByAdmin`, `removePropertyByAdmin(propertyId)` | `getAllProductsByAdmin`, `updateProductByAdmin`, `removeProductByAdmin(productId)` |
  | `getFavorities`, `getVisited` (return `Properties`) | same names, return `Products` |
  | Property search: `locationList`, `typeList`, `roomsList`, `bedsList`, `options`, `squaresRange` | removed; replaced by `categoryList`, `pricingList`, `tagList` (Step 6 part 13, see the row below) |
  | Product list search: `PIsearch` (`memberId`, `pricesRange` as `Int`, `periodsRange`, `text`), `CPISearch` / `ALPISearch` (`productStatus` only); `sort: productPrice` put products without a price first in ASC; `search` fields were not validated | Since Step 6 part 13: all three search inputs share `categoryList: [AgentCategory!]`, `pricingList: [ProductPricing!]`, `pricesRange`, `tagList: [String!]` and `text`. `ALPISearch` also gets `memberId` and `periodsRange`; `CPISearch` has no `memberId` (always the caller). `PricesRange` is `Float!` (≥ 0) and only matches `ONE_TIME` / `SUBSCRIPTION` products (D-03); with `pricingList`, only the overlap is matched. `start > end` → `BAD_REQUEST` `INVALID_PRICE_RANGE`. `tagList` matches products that have **all** the tags (normalized like `productTags`). The rules inside `search` are now enforced (`BAD_REQUEST`): unknown enum values, an invalid `memberId`, `text` over 100 characters, more than 10 tags, negative prices. `sort: productPrice` puts products without a price last in both directions; every product sort breaks ties by the newest `_id`. `getCreators` gets the sort `memberProducts` (a sort option only, not part of `memberRank`, D-22) |
  | `createProduct(input)` with title, price, images and an optional desc | Since Step 6 part 11: `productCategory: AgentCategory!` and `productPricing: ProductPricing!` are required; `productDesc` is required (20–3000 characters); `productImages` needs at least 1 image; optional `productDemoUrl` (http(s), max 500) and `productTags` (max 10, 1–30 characters, returned normalized: trimmed, lowercased, no duplicates). `updateProduct` / `updateProductByAdmin` reject `null` for category, pricing, tags, images and desc, and `''` for desc |
  | `Product.productPrice: Float!`, `ProductInput.productPrice: Float!`; any price with any pricing (including 0) | Since Step 6 part 12 (D-03): `Product.productPrice` and `ProductInput.productPrice` are nullable `Float`; the price is `null` for `FREE` / `CUSTOM` (typed clients must handle `null`). `createProduct`, `updateProduct` and `updateProductByAdmin` return `BAD_REQUEST`: `PRICE_NOT_ALLOWED` ("Price is not allowed for FREE and CUSTOM pricing!") for a price with `FREE` / `CUSTOM`, and `PRICE_REQUIRED` ("Price greater than 0 is required for ONE_TIME and SUBSCRIPTION pricing!") for a missing price or one ≤ 0 with `ONE_TIME` / `SUBSCRIPTION`. Updates check the **final** pair (stored values merged with the input): leave `productPrice` out to keep it, send `null` to clear it. Switching to `FREE` / `CUSTOM` without a price clears the stored price; switching to `ONE_TIME` / `SUBSCRIPTION` needs a price unless one is already stored. `SUBSCRIPTION` prices are per month, all prices in USD (D-06) |
  | `PropertyStatus` enum; `PropertyStatus.SOLD`, `soldAt`, `constructedAt`, barter/rent | `ProductStatus`; SOLD and the dates removed. Since Step 6 part 15 (D-16, D-29): `updateProduct` and `updateProductByAdmin` accept `PAUSED`. Both owner and admin can pause, resume, and delete from `ACTIVE` or `PAUSED`, and can edit a paused product's other fields. Sending the current status again is no change. A status change outside these rules → `BAD_REQUEST` `INVALID_PRODUCT_STATUS_CHANGE`. A deleted product (`DELETE` is final), or one whose status changed concurrently (e.g. a second `DELETE`), → `NOT_FOUND` `UPDATE_FAILED`. `memberProducts` counts `ACTIVE` + `PAUSED`: it drops only on delete, never on pause or resume |
  | `LikeGroup` / `ViewGroup` / `CommentGroup` `PROPERTY` | `PRODUCT` (+ `BRIEF` for view/comment). Since Step 6 part 9, `CommentGroup.PROPERTY` no longer exists: `createComment` with `commentGroup: PROPERTY` fails GraphQL validation (`GRAPHQL_VALIDATION_FAILED`). The other group enums are not in the GraphQL schema |
  | `imagesUploader(target: "property")` | `target: "product"` |
  | — | Since Step 7 part 2 (D-04, D-05, D-30, D-31): new type `Brief` (`briefCategory: AgentCategory!`, `briefStatus: BriefStatus!` (`OPEN` / `CLOSED` / `DELETE`), `briefTitle`, `briefContent`, nullable `briefBudget: Float` (USD; `null` = "open to offers"), nullable `briefDeadline`, `briefViews`, `briefComments`, nullable `closedAt` / `deletedAt`, `memberData` with contact fields `null` for guests). New operations:<br>• `createBrief(input: BriefInput!)`, USER only (a CREATOR or ADMIN gets `FORBIDDEN` `ONLY_SPECIFIC_ROLES_ALLOWED`). `briefTitle` 3–100 and `briefContent` 20–3000 characters; `briefBudget`, if sent, > 0 (`BAD_REQUEST` "Budget must be greater than 0!"); `briefDeadline`, if sent, in the future (`BAD_REQUEST` `DEADLINE_IN_PAST`).<br>• `getBrief(briefId)`, public: `OPEN` and `CLOSED` briefs for everyone, guests included; a deleted or missing brief → `NOT_FOUND` / `NO_DATA_FOUND`. A view is counted only on an `OPEN` brief, once per logged-in member, never for the owner.<br>• `updateBrief(input: BriefUpdate!)`, USER and owner only (someone else's, missing or deleted brief → `NOT_FOUND` `UPDATE_FAILED`). Status changes: close (`OPEN → CLOSED`), reopen (`CLOSED → OPEN`), delete from either; `DELETE` is final; sending the current status is no change; anything else → `BAD_REQUEST` `INVALID_BRIEF_STATUS_CHANGE`. A closed brief's fields can be edited. Leave a field out to keep it; `null` is rejected for category, status, title and content, and clears `briefBudget` / `briefDeadline`. A sent deadline must be in the future; reopening needs the final deadline empty or in the future, so a brief whose deadline has passed is reopened with a new deadline or `null` in the same call (`DEADLINE_IN_PAST`). A concurrent change (e.g. a second `DELETE`) → `NOT_FOUND` `UPDATE_FAILED`. `memberBriefs` counts `OPEN` + `CLOSED`.<br>• A malformed `BriefUpdate._id` → `BAD_REQUEST`.<br>• Since Step 7 part 3: `getBriefs(input: BriefsInquiry!)`, public (guests included): only `OPEN` briefs unless `search.briefStatus: CLOSED`; filters `memberId` (another member's profile), `categoryList`, `text` (title, max 100 characters). `getMyBriefs(input: MyBriefsInquiry!)`, USER only: the caller's `OPEN` and `CLOSED` briefs, or one status via `search.briefStatus`. `briefStatus: DELETE` in either → `BAD_REQUEST` `NO_DATA_FOUND`. `sort`: `createdAt` (default), `updatedAt`, `briefViews`, `briefBudget`, `briefDeadline`; briefs without a budget / deadline are always last, in both directions. A malformed `search.memberId`, unknown `sort`, or `page`/`limit` < 1 → `BAD_REQUEST`.<br>• Since Step 7 part 4, ADMIN only: `getAllBriefsByAdmin(input: AllBriefsInquiry!)`, every status incl. `DELETE`, filters `briefStatus`, `memberId`, `categoryList`, `text`, same sorts. `updateBriefByAdmin(input: BriefUpdate!)`: any member's brief, same rules and errors as `updateBrief` (a deleted or missing brief → `NOT_FOUND` `UPDATE_FAILED`). `removeBriefByAdmin(briefId)`: hard delete of a `DELETE` brief only; an `OPEN` / `CLOSED` or missing brief → `NOT_FOUND` `REMOVE_FAILED`. **Frontend:** "closed" badge, close / reopen / delete buttons for the owner, no comment box on closed briefs (Step 8) |
  | `getComments(search: { commentRefId })` | Since Step 6 part 14 (D-16): `search: { commentRefId, commentGroup }`, `commentGroup` required (without it: `GRAPHQL_VALIDATION_FAILED`). Only comments of that group are returned. For `PRODUCT`: a missing, deleted, or paused product (unless the caller is the owner or an admin) → `NOT_FOUND` / `NO_DATA_FOUND` (before: an empty list or the comments). `BRIEF` → `BAD_REQUEST` until Step 8 part 1. Since Step 8 part 1 (D-30): for `BRIEF`, comments of `OPEN` and `CLOSED` briefs are returned to everyone, guests included; a deleted or missing brief → `NOT_FOUND` / `NO_DATA_FOUND`. Since Step 8 part 2: `ARTICLE` / `MEMBER` targets are checked too (before: a missing target gave an empty list). A missing or deleted article, or a missing or deleted member → `NOT_FOUND` / `NO_DATA_FOUND`; comments of a blocked member stay readable, as its profile (`getMember`) does |
  | `createComment` with `commentGroup: BRIEF` always failed (`NOT_FOUND` / `NO_DATA_FOUND`) | Since Step 8 part 1 (D-30): any logged-in member, the brief's owner included, can comment on an `OPEN` brief, and `briefComments` goes up by 1. A `CLOSED`, deleted or missing brief → `NOT_FOUND` / `NO_DATA_FOUND`. **Frontend:** no comment box on closed briefs, but show their comments |
  | Deleting a comment (`updateComment` with `commentStatus: DELETE`, `removeCommentByAdmin`) left `productComments` / `briefComments` / `articleComments` / `memberComments` unchanged | Since B19 (Step 8 part 5): the target's counter drops by 1, exactly once per comment. A second `DELETE` → `NOT_FOUND` `UPDATE_FAILED` (unchanged); `removeCommentByAdmin` on an already deleted comment removes it without changing the counter |
  | `getProduct` returned only `ACTIVE` products, to everyone | Since Step 6 part 14 (D-16): the owner and admins also get their `PAUSED` product, and no view is recorded on it. Everyone else gets `NOT_FOUND` / `NO_DATA_FOUND` for paused, deleted and missing products alike; deleted products are hidden from admins too (use `getAllProductsByAdmin`). `PAUSED` can be set since Step 6 part 15 |
  | Nested `search` rules were never checked outside products: any `search.text` length, malformed ids reached the database (`INTERNAL_SERVER_ERROR`) | Since B16: `search.text` over 100 characters → `BAD_REQUEST` in `getBoardArticles`, `getCreators` and `getAllMembersByAdmin`. A malformed id → `BAD_REQUEST` (before: `INTERNAL_SERVER_ERROR`) for `getBoardArticles` `search.memberId`, `getComments` `search.commentRefId` (also `""`) and `getMemberFollowings` / `getMemberFollowers` `search.followerId` / `followingId`. `CreatorsInquiry.search` (`CRISearch`) no longer has `memberStatus` / `memberType`: sending them fails GraphQL validation (`GRAPHQL_VALIDATION_FAILED`); `getCreators` always returned only active creators anyway |
  | A malformed or empty id argument returned `INTERNAL_SERVER_ERROR` (`updateMemberByAdmin`: a Mongoose `CastError`) | Since B18: `BAD_REQUEST` with `"<arg> must be a mongodb id"` (also in `extensions.validationErrors`) for `getProduct`, `likeTargetProduct`, `removeProductByAdmin` (`productId`); `getBrief`, `removeBriefByAdmin` (`briefId`); `getBoardArticle`, `likeTargetBoardArticle`, `removeBoardArticleByAdmin` (`articleId`); `removeCommentByAdmin` (`commentId`); `getMember`, `likeTargetMember` (`memberId`); `subscribe`, `unsubscribe` (`input`); and `_id` in `updateProduct`, `updateProductByAdmin`, `updateBoardArticle`, `updateBoardArticleByAdmin`, `updateComment`, `updateMemberByAdmin` (`"_id must be a mongodb id"`). Auth / role errors still come first. Valid ids and the schema are unchanged |
  | Guards trusted the JWT only: a blocked or deleted member's token kept working until it expired (30 days); an expired or invalid token in a logged-in operation gave `INTERNAL_SERVER_ERROR` (`jwt expired`, `invalid signature`) | Since B17, every guarded operation checks the member in the DB: a **blocked** member → `FORBIDDEN` `BLOCKED_USER` ("You have been blocked!"); a **deleted** or missing member, or an expired / invalid / malformed token → `UNAUTHENTICATED` `NOT_AUTHENTICATED`. Public operations (`getMember`, `getProduct`, `getProducts`, `getComments`, …) treat such a token as a **guest**: no `meLiked`, no view recorded, no access to their own paused product (contact fields were already `null` for them, D-23). **Frontend:** on `UNAUTHENTICATED`, or `FORBIDDEN` with `BLOCKED_USER`, clear the token and redirect to login |
  | Error codes: almost every business error returned `extensions.code: INTERNAL_SERVER_ERROR` | Since B15 part 1, messages unchanged unless stated:<br>• **`NOT_FOUND`**: `getProduct`, `getBoardArticle` and `getMember` when the item is missing or hidden; `likeTargetProduct`, `likeTargetBoardArticle` and `likeTargetMember` when the target is missing; `createComment` when the target is missing or not `ACTIVE`; `unsubscribe` when not following; the owner updates `updateProduct` (missing, not yours, or deleted; since Step 6 part 15 a `PAUSED` product can be updated), `updateBoardArticle` and `updateComment` (missing, not yours, or not `ACTIVE`); `updateProductByAdmin`, `updateBoardArticleByAdmin` and `updateMemberByAdmin`; `removeProductByAdmin`, `removeBoardArticleByAdmin` and `removeCommentByAdmin`.<br>• **`BAD_REQUEST`**: `subscribe` to yourself; `getMemberFollowings` / `getMemberFollowers` without a member id; `createComment` with a malformed `commentRefId`; `getCreatorProducts` asking for `DELETE`.<br>• **`UNAUTHENTICATED`**: `updateMember` by a blocked or deleted member, with the message changed from `UPDATE_FAILED` to `NOT_AUTHENTICATED`; any guarded operation without a token (`TOKEN_NOT_EXIST`, before: `BAD_REQUEST`).<br>Real server faults still return `INTERNAL_SERVER_ERROR` |
  | Duplicate nick, phone or product title: `signup` and `createProduct` returned `BAD_REQUEST` (`createProduct` with `CREATE_FAILED`); the four update operations returned `INTERNAL_SERVER_ERROR` with the raw MongoDB `E11000 …` text | Since B15 part 2, every duplicate returns **`CONFLICT`**:<br>• `signup`, `updateMember`, `updateMemberByAdmin`: `USED_MEMBER_NICK_OR_PHONE` ("Already used member nick or phone")<br>• `createProduct`, `updateProduct`, `updateProductByAdmin`: new `USED_PRODUCT_TITLE` ("A product with this title already exists for this creator!")<br>Other `signup` / `createProduct` failures keep `BAD_REQUEST` |
  | `login` errors: `NO_MEMBER_NICK` (unknown nick or deleted member), `WRONG_PASSWORD`, `BLOCKED_USER` (checked before the password), all with `INTERNAL_SERVER_ERROR` | Since B15 part 3 (D-27): an unknown nick, a deleted member and a wrong password all return **`UNAUTHENTICATED`** with `INVALID_CREDENTIALS` ("Wrong member nick or password!"). A blocked member gets **`FORBIDDEN`** with `BLOCKED_USER` only when the password is correct; with a wrong password they get `INVALID_CREDENTIALS` like everyone else. `NO_MEMBER_NICK` no longer exists. Show one login error; there is no separate "unknown nick" state |
  | `removeBoardArticleByAdmin` hard-deleted only `ACTIVE` articles; an article already set to `DELETE` could not be removed | Since B15 part 4 (D-28): it removes only articles with `articleStatus: DELETE`, like `removeProductByAdmin`. An `ACTIVE` article returns `NOT_FOUND` with `REMOVE_FAILED`. Admin UI: first `updateBoardArticleByAdmin` with `articleStatus: DELETE`, then `removeBoardArticleByAdmin` |
  | Text limits: `commentContent` 1–100, chat 1–500, `articleContent` 3–250, `memberDesc` unlimited | Since Step 13a (D-35): `commentContent` 1–1000, chat 1–3000 (`INVALID_CHAT_MESSAGE` now says 3000), `articleContent` 3–3000, `memberDesc` max 500 (`BAD_REQUEST`); `articleTitle` unchanged |
  | `likeTarget*` returned the target without `meLiked` | Since Step 13a (D-37): `meLiked` is filled for the caller (one entry after a like, `[]` after an unlike) |
  | — | Since Step 13a (D-37): nullable `Product.productRankPosition` and `Member.memberRankPosition` (1 = top; `null` when unranked), set nightly |
  | Upload over the size limit → `INTERNAL_SERVER_ERROR` `Upload failed!` | Since Step 13a (D-36): `BAD_REQUEST` `Image must be at most 15 MB!`; more than 10 `productImages` → `BAD_REQUEST` |
  | `sayHello`, `checkAuth`, `checkAuthRoles` | removed in Step 13a (Nestar test queries; use `getMe`) |
  | — | D-42: `getProfileVisitors(input: OrdinaryInquiry): ProfileVisitors` (USER, CREATOR) and `Member.memberBrowsePrivately` (own value only; set through `updateMember`) |
  | A repeat view kept the first visit's time; an admin's views were counted | B24, D-42: `getVisited` follows the latest visit; admins record no views |
  | — | D-43: `getProductFacets(input: PIsearch): ProductFacets` (public): live counts per category and pricing for the `/agents` filters |
  | — | D-45: `getCreators` joins ACTIVE agents (`memberActiveProducts`, `memberCategories`, `memberTopProducts`, `meFollowed`), filters `categoryList` / `withAgentsOnly` / `followingOnly`, sorts `memberFollowers` / `creatorProducts` / `creatorName`, wider text search; `getCreatorFacets` and `getCreatorStats` (public) |
  | — | D-46: `getBoardArticles` text search over title, content and author; sort `articleComments`; newest `_id` breaks sort ties; `getArticleFacets(input: BAISearch): ArticleFacets` and `getCommunityStats: CommunityStats` (public) |
  | — | D-44: brief filters `budgetTypeList` and `hidePastDeadline`, sort `briefComments`, "deadline soonest" order; `getBriefFacets(input: BISearch): BriefFacets` and `getOpenBriefStats: OpenBriefStats` (public) |

- [ ] In the frontend repo, remove the real-estate pages and filters (location, beds, rooms, square, barter/rent, sold state) in the same step (D-10).
- [ ] Contact info must come from the API's null-for-guests behaviour, not only from hiding it in the UI (D-07).
- [ ] After S9 the token holds only `_id`, `memberType`, `memberNick`. Load the member profile from the login response, and on page reload from the API, never from the token.
- [ ] Show placeholder when memberImage is '' (D-15).
- [ ] Community chat (D-19):
  - render message text as plain text only (text nodes, or the framework's default escaping), never as HTML (`innerHTML` / `dangerouslySetInnerHTML`)
  - hide the send box for guests (they can only read)
  - show the server's validation and rate-limit errors
  - use only the public member fields (`_id`, `memberNick`, `memberImage`, `memberType`)
- [ ] Owner product management: pause/resume buttons (`ACTIVE ↔ PAUSED`), and a "paused" badge in the owner's own product list (D-16).
- [ ] Handle `NO_DATA_FOUND` from `getProduct` for paused products (e.g. old links and shared URLs). Hide like/comment controls on the owner's own paused product (D-16).

---

## Step 13 — Refactors and cleanup

- [x] Extract the shared single-file save logic (format check, mkdir, pipeline, partial-file cleanup) used by `imageUploader` and `imagesUploader` into one helper.
  - Both uploaders in `api/components/member/member.resolver.ts` currently repeat the same steps:
    - MIME check against `validMimeTypes`
    - `getSerialForImage` + `getUploadPath`
    - `mkdir(dirname(url), { recursive: true })`
    - `pipeline(createReadStream(), createWriteStream(url))`
    - `unlink` of the partly written file on failure

    This logic came from the fixes after Step 6 part 10.
  - Keep each uploader's own behaviour: `imageUploader` throws plain messages. `imagesUploader` adds the `(file N: name)` label and stays all-or-nothing, so it also removes the other files of the request.
- [ ] Move the helper functions from `api/libs/config.ts` to `api/libs/utils.ts`: `libs/config.ts` holds settings, and `libs/utils.ts` holds helpers.
  - `libs/utils.ts` was created in Step 6 part 11 with `normalizeTags()`.
  - Candidates to move: `escapeRegex`, `getSerialForImage`, `getUploadPath`, `shapeInToMongoObjectId`, and the `$lookup` builders (`lookupMember`, `lookupAuthMemberLiked`, …).
  - Update every import in the same commit. This is a pure move with no behaviour change.
- [x] guards (auth/roles/without) use console.log for memberNick; move to Logger.debug or remove
- [ ] `getBoardArticle` and `getMember` should use `isBoardArticleVisible` / `isMemberVisible`, so each visibility rule lives in one place.
  - Both helpers were added in Step 8 part 2 for `getComments`. The two single reads still filter by status in their own query (`articleStatus: ACTIVE`, `memberStatus: { $in: [ACTIVE, BLOCK] }`).
  - Load by `_id`, then check the helper, as `getProduct` / `getBrief` do. In `getMember`, the `memberViews` increment reuses the same `search`; keep its filter unchanged or move it to `memberStatsEditor`. No behaviour change.
- [x] Fix the existing lint problems, so `npm run lint` passes. Found in Step 11 part 1 (before that part, none in test files).
  - `npm run lint` (with `--fix`) leaves **42 problems** (38 errors, 4 warnings), all in `api/`. Run without `--fix`, ESLint reports 43: the extra one is the `prettier/prettier` error in `Notice.model.ts:27` (a line with only tabs), which `--fix` rewrites. Until it's fixed, revert that `--fix` change before a commit.
  - Each fix is a type or unused-code change with no behaviour change.

    | File | Problems | Cause and fix |
    |---|---|---|
    | `components/like/like.service.ts:79–81` (`getFavoriteProducts`) | 7 errors: `no-unsafe-assignment` ×2, `no-unsafe-member-access` ×3, `no-unsafe-call`, `no-unsafe-return` | `aggregate()` returns `any[]`, so `data[0].metaCounter` and `data[0].list.map(…)` are untyped. Type the aggregate result (e.g. `aggregate<{ list: { favoriteProduct: Product }[]; metaCounter: … }>`). |
    | `components/view/view.service.ts:63–64` (`getVisitedProducts`) | 7 errors: the same set as the like service | The same pattern with `visitedProduct`; the same fix. |
    | `components/member/member.resolver.ts` | 4 errors | `checkAuth` (54) and `checkAuthRoles` (63) are `async` without `await` (`require-await`): drop `async` or return the string as it is. `imageUploader` (144) and `imagesUploader` (177) return `any` / `any[]` (`no-unsafe-return`): type the values they return. |
    | `libs/dto/member/member.update.ts` | 7 errors (`no-unsafe-member-access`), lines 21, 27, 38, 69, 74, 80, 91 | The B11 / B2 / B12 `@ValidateIf((o) => o.<field> !== undefined)` callbacks have an untyped `o`. Type it as the class: `(o: MemberUpdate) => …` / `(o: MemberUpdateByAdmin) => …`. |
    | `libs/dto/product/product.update.ts` | 7 errors (`no-unsafe-member-access`), lines 36, 42, 47, 52, 72, 81, 87 | The same `@ValidateIf` pattern: `(o: ProductUpdate) => …`. |
    | `libs/dto/board-article/board-article.update.ts` | 3 errors (`no-unsafe-member-access`), lines 13, 18, 24 | The same: `(o: BoardArticleUpdate) => …`. |
    | `libs/dto/comment/comment.update.ts` | 2 errors (`no-unsafe-member-access`), lines 13, 18 | The same: `(o: CommentUpdate) => …`. |
    | `socket/socket.gateway.ts` | 1 error, 3 warnings | `retrieveAuth(req: any)` (79): `req.url` is untyped (`no-unsafe-member-access`, `no-unsafe-argument`); type `req` as `IncomingMessage` (`http`). Unused `server` parameter of `afterInit` (72) and unused `err` in its `catch` (92): remove them or prefix them with `_`. |
    | `schemas/Notice.model.ts` | 1 warning (+ the prettier error above) | `mongoose` default import unused (line 1); the whitespace-only line 27. |

- [x] Unit specs for the chat gateway (`api/socket/socket.gateway.ts`), left out of Step 11 by owner decision: message validation (D-19 condition 3, S6), only authenticated members send (condition 2, S5), the per-member rate limit across sockets (condition 4, S7), public `memberData` fields only (condition 1, S3), and the member status check on connection (condition 7, S4). The gateway needs fake `ws` clients and a mocked `AuthService` / `Member` model.
- [x] Add `@IsEnum(...)` to the required enum fields of the create inputs, which have only `@IsNotEmpty()`. Found in Step 11 part 2.
  - **Where:** `api/libs/dto/product/product.input.ts:39` (`ProductInput.productCategory`) and `:43` (`productPricing`); `api/libs/dto/brief/brief.input.ts:36` (`BriefInput.briefCategory`); `api/libs/dto/comment/comment.input.ts:13` (`CommentInput.commentGroup`) and `:37` (`CISearch.commentGroup`); `api/libs/dto/board-article/board-article.input.ts:14` (`BoardArticleInput.articleCategory`).
  - **Why it's not a bug through the API:** GraphQL rejects an unknown enum value before the `ValidationPipe` runs.
  - **Why fix it anyway:** `npm run seed` and `npm run create-admin` call the services directly and check their input with the same DTOs (`validated()` in `scripts/script-utils.ts`), so an unknown value in the seed data would pass and be stored. The update inputs already use `@IsEnum` (B11).
- [ ] Check the tag length after trimming, not before. Found in Step 11 part 2.
  - **Where:** `@Length(1, productTagMaxLength, { each: true })` on `ProductInput.productTags` (`product.input.ts:67`), `ProductFilters.tagList` (`:136`) and `ProductUpdate.productTags` (`product.update.ts:76`).
  - **Problem:** the length is checked on the raw value, but the tag is saved after `normalizeTags` (trim, lowercase). A 30-character tag sent with spaces around it is rejected, although the stored tag would be 30 characters. The reverse can't happen, so nothing too long is stored.
  - **Fix:** trim before validating (e.g. `@Transform` on the field, which the `ValidationPipe` applies through `plainToInstance`), or accept it and document that the limit counts the spaces. Decide which; either way it's a small, client-visible change (Step 12 table).
- [x] Remove the outdated "Write-only until D-07: not a field on the Member output type yet" comment above `memberEmail` in `MemberUpdate` and `MemberUpdateByAdmin` (`api/libs/dto/member/member.update.ts:43`, `:96`). Since Step 9, `memberEmail` / `memberWhatsapp` are fields of the `Member` output type, returned only to authenticated requests (D-07, D-23). Keep the "Send null to remove the contact" part.
- [x] Remove or hide the Nestar test queries `sayHello`, `checkAuth` and `checkAuthRoles`. Found while writing `docs/FRONTEND_MIGRATION.md`.
  - **Where:** `api/app.resolver.ts` (`sayHello`, public, returns `'GraphQL API Server'`, so `AppResolver` would become empty) and `api/components/member/member.resolver.ts:52–66` (`checkAuth`, `AuthGuard`; `checkAuthRoles`, `RolesGuard` with `@Roles(USER, CREATOR)`).
  - **Problem:** they are part of the public schema, but no app feature, spec or script uses them. The frontend guide tells clients not to call them.
  - **Fix:** delete them, or keep them out of production builds if they're still useful for manual guard checks. Deleting `checkAuth` / `checkAuthRoles` also clears their two `require-await` lint errors (see the lint table above). A schema change: record it in the Step 12 table and `docs/FRONTEND_MIGRATION.md`.
- [ ] Decide what to do with `memberAuthType`. Found while writing `docs/FRONTEND_MIGRATION.md`; check the ER doc and decide there, not before.
  - **Current state:** `MemberAuthType` (`PHONE`, `EMAIL`, `TELEGRAM`) is an optional `MemberInput.memberAuthType` at signup (`api/libs/dto/member/member.input.ts:52`), a non-null `Member.memberAuthType` in the output type, and a schema field with default `PHONE` (`api/schemas/Member.model.ts:18`). Nothing reads it: there is only nick + password login, and `auths` is out of scope for the MVP.
  - **ER doc:** `docs/agentshub-er.md:35` lists it as "unchanged from Nestar" (NN), and line 237 keeps the enum as in Nestar. No decision covers it.
  - **To decide:** keep it as is for a later auth method, drop it from the signup input only (the client can set a value that means nothing), or remove it everywhere. Record the choice as a new decision and update the ER doc, the Step 12 table and `docs/FRONTEND_MIGRATION.md` together.

- **Done in Step 13a** (items above ticked): the upload helper is `api/libs/upload.ts` (`saveUpload`, `removeUploads`); the guards' `memberNick` logs were removed; `npm run lint` reports 0 problems (the table's fixes, plus `Notice.model.ts`); `api/socket/socket.gateway.spec.ts` covers D-19 conditions 1, 2, 3, 4 and 7; `@IsEnum` on the five create-input enums, with tests; the `memberEmail` comment; `sayHello`, `checkAuth` and `checkAuthRoles` were deleted (`AppResolver` with them).
- **Still open:** moving the helpers from `libs/config.ts` to `libs/utils.ts`; `getBoardArticle` / `getMember` using the visibility helpers; the tag length after trimming (needs a decision); `memberAuthType` (needs a decision).

## Step 13a — Fixes from the client walk-through

Found while checking the Next.js client in the browser (2026-10). Decisions D-34 … D-37 (Proposed).

- [x] **1. Crash on legacy data (B22, D-34):** process `unhandledRejection` handler; see B22.
- [x] **2. Legacy data migration (D-34):** `npm run migrate:legacy` (dry run) / `-- --apply`. Rules and tests in `apps/agentshub-batch/src/maintenance/legacy-data(.spec).ts`. Not yet run against the dev database: run the dry run, back up, then `--apply`, then the dry run again (must report 0).
- [x] **3. Limits (D-35):** comment 1–1000, chat 1–3000, article content 3–3000, `memberDesc` max 500. DTO specs and the gateway spec cover each bound.
- [x] **4. Like response:** `likeTargetProduct` / `likeTargetMember` / `likeTargetBoardArticle` return `meLiked` for the caller (`withMeLiked`, D-37).
- [x] **5. Rank position (D-37):** nullable `productRankPosition` / `memberRankPosition`, written by the nightly batch after ranking, removed by the rollback.
- [x] **6. Chat:** a member blocked or deleted after connecting is re-checked on each message (after the rate limit, so at most one read per member per second); they become a guest and get `NOT_AUTHENTICATED`. A database error refuses the message. Closes the gap noted in D-33.
- [x] **7. Upload errors (D-36):** too big → `BAD_REQUEST` `Image must be at most 15 MB!`; wrong type, unknown target, no file name → `BAD_REQUEST`; only server faults are `INTERNAL_SERVER_ERROR`.
- [x] **8. Products:** `@ArrayMaxSize(10)` on `productImages` (input and update); `productTags` already had it.
- [x] **9. Orphan uploads (D-36):** `npm run clean:uploads` (dry run) / `-- --apply`.
- [x] **10. Cleanup:** debug `console.log` calls removed (guards, `checkAuth`, `getMember`, `memberStatsEditor`, like and view services). Kept: the `Query:` / `Mutation:` resolver logs (convention), error logs, `formatError` and startup logs.
- [x] **Found in the walk-through, D-38:** comments of a deleted member linked to a profile that answers 404. every member lookup now leaves a deleted member out (`memberData` / `followerData` / `followingData` null, the item stays), and `getProduct` / `getBrief` / `getBoardArticle` use `getAuthorData`; unit and e2e tests added.
- [x] **D-39:** deleting a member (`updateMemberByAdmin` → `DELETE`) removes their follows in both directions and lowers the other side's counters; `npm run cleanup:follows` does it for members deleted earlier.
- [x] **D-40:** admins can't follow or be followed (`subscribe` is USER / CREATOR only; an admin target → `NOT_FOUND`); `npm run cleanup:follows` also removes admins' old follows.
- [x] **D-41:** uploads are re-encoded with sharp (WebP, max 1600 px, no EXIF/GPS), limit 10 MB, `INVALID_IMAGE` for unreadable files; `npm run optimize:uploads` for old files.
- **Not run here:** the e2e suites (the sandbox could not download the `mongod` binary); run `npm run test:e2e` locally.

---

## Open decisions (recorded in `docs/decisions.md` as D-12 … D-20)

1. Rename the apps `nestar-api` / `nestar-batch` (Step 3). **Accepted as D-12:** `agentshub-api` / `agentshub-batch`.
2. Fresh DB vs. migrating Nestar members (Step 3). **Accepted as D-13:** new empty dev database `agentsHub` plus a seed script.
3. Restrict `memberType` at signup to `USER | CREATOR` (Step 5, D-02). **Accepted as D-14:** required `@IsIn([USER, CREATOR])` at signup, no `memberType` in any update input, first admin created only by the seed script.
4. Default `memberImage` path (Step 5). **Accepted as D-15:** default `''` means no image. The frontend shows a placeholder, and the DB never stores a placeholder path.
5. `PAUSED` semantics: counter effect, owner visibility, and re-activation (Step 6). **Accepted as D-16:** option B. Visible only to the owner and admins. No likes, views or comments. Owner toggles `ACTIVE ↔ PAUSED`. `memberProducts` changes only on create and delete. Favorites/visited show `ACTIVE` only.
6. Does `productComments` count in product ranking? (Step 10) **Accepted as D-17:** no. Product ranking uses only likes and views; a ranking signal must not be inflatable by a single member. The current formula already complies, so Step 10 only renames the fields.
7. Like/View index field order vs. the ER doc; `notificationDesc` NN vs. optional (Step 8). **Accepted as D-18:** keep the memberId-first indexes (ER doc updated). `notificationDesc` becomes optional (ER doc updated). `productDesc` becomes required (code fixed in Step 6). Rule: choose what is right for the product, not whichever was written first.
8. Keep or remove the WebSocket chat (Step 8, D-08). **Accepted as D-19:** keep the community chat, which partly supersedes D-08. Conditions: public fields only, authenticated senders only, 1–500 trimmed characters, 1 message per second per member, plain-text rendering. A 1:1 chat needs its own decision.
9. When to fix the existing bugs. **Accepted as D-20:** option C (hybrid).
   - Bugs in surviving code, and all security holes, are fixed in Step 2.5 before step 3, security first (S1–S8, then B1–B9).
   - Bugs in rewritten code are fixed inside their step.
   - Each fix gets its own `fix: <what>` commit and a verification.
