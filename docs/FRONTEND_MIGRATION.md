# Frontend migration guide: Nestar → AgentsHub

This guide is for the developer converting the Nestar web app to AgentsHub. It lists every API change the frontend has to follow, page by page, so you don't need to read the backend code.

References like **D-16**, **B17** or **S9** point to `docs/decisions.md` (decisions) and `docs/migration-audit.md` (bugs and security items) if you want the reasoning. You don't need them to do the work.

## 0. What changed, in one paragraph

Nestar was a real estate marketplace: agents listed properties. AgentsHub is a marketplace for AI agents (D-01):

- **CREATOR** members publish **Products** (listings for AI agents they built). Products replace properties.
- **USER** members publish **Briefs** (a business need for a custom agent). Briefs are new.
- There is no in-platform deal flow. Members contact each other off-platform through the email / Telegram shown on profiles, visible to logged-in members only (D-07, D-08).
- **Naming trap:** in Nestar, "agent" meant the real-estate agent (a member role). In AgentsHub, "agent" means the AI agent (the product). Every old "agent" identifier for the role is now **creator**.

### How each page section is laid out

1. **Operations:** old → new GraphQL operation, and who may call it.
2. **Fields:** what changed in the data the page reads and sends.
3. **Errors:** the error codes and messages the page must handle.
4. **UI hints:** what to show, hide or ask.

### Getting the live schema

The API is code-first; there is no schema file in the repo. Run the API (`npm run start:dev`) and introspect `http://localhost:<PORT_API>/graphql`, e.g. for codegen:

```bash
npx graphql-codegen   # with schema: http://localhost:3000/graphql in codegen.yml
# or just the SDL:
npx get-graphql-schema http://localhost:3000/graphql > schema.graphql
```

Regenerate your client types after every backend update. Section 2 of this guide lists all renames so you can update queries by hand.

---

## 1. Global changes

These apply to every page. Build them once (API client, error handler, auth store) before converting pages.

### 1.1 Auth flow

- **Token:** send `Authorization: Bearer <accessToken>` on every request when logged in. `signup` and `login` return the token in `Member.accessToken`. It expires after 30 days.
- **The token only holds `_id`, `memberType` and `memberNick` (S9).** Don't decode it to fill the profile. Keep the `Member` returned by `login` / `signup` in your store, and after a page reload load it with **`getMe`** (D-33).
- **Current member** (`getMe: Member!`, logged in, D-33): returns the member of the token, **with their own `memberPhone` / `memberEmail` / `memberTelegram`**. Call it on app start or page reload when a token is stored. It never returns an `accessToken`; keep the stored one.
  - no token, expired / invalid token, deleted member → `UNAUTHENTICATED`: clear the token
  - blocked member → `FORBIDDEN` with `extensions.reason: "MEMBER_BLOCKED"`: clear the token, show the "blocked" screen
- **Signup** (`signup(input: MemberInput!)`):
  - `memberType` is **required** and must be `USER` or `CREATOR` (D-14). `ADMIN` is rejected. The type can never change later, so a person who wants to both sell and post briefs needs two accounts (D-02). Make the choice explicit in the signup form ("I build AI agents" / "I need an AI agent").
  - `memberNick` 3–20 characters (D-70), `memberPassword` at least 8 characters (see 3.1).
  - **D-68:** signup takes `verificationToken` (from `verifySignupCode`, see 3.1) instead of `memberPhone`. The member first picks where to get the code: Telegram (a phone number) or email. The phone number or email comes from the token; `memberAuthType` becomes `TELEGRAM` or `EMAIL`. Errors: `BAD_REQUEST` `"Your verification has expired. Verify again!"` (back to the code step).
  - Signup can't set Telegram; the member adds it later in the profile.
- **Login** (`login(input: LoginInput!)`): one error for every failed login (D-27):
  - unknown nick, deleted member or wrong password → `UNAUTHENTICATED`, message `"Wrong member nick or password!"`. There is **no** "unknown nick" state any more (`NO_MEMBER_NICK` is gone). Show one generic message.
  - a blocked member with the **correct** password → `FORBIDDEN`, `"You have been blocked!"`, `extensions.reason: "MEMBER_BLOCKED"` (D-33).
- **Every logged-in operation checks the member in the database (B17):**
  - blocked member → `FORBIDDEN` with message `"You have been blocked!"` (`BLOCKED_USER`) and `extensions.reason: "MEMBER_BLOCKED"` (D-33)
  - deleted or missing member, expired / invalid / malformed token → `UNAUTHENTICATED` (`"You are not authenticated, please login first!"`)
  - no token at all → `UNAUTHENTICATED` (`"Bearer Token is not provided!"`)
  - **Rule for the client:** on `UNAUTHENTICATED`, or on `FORBIDDEN` with `extensions.reason === "MEMBER_BLOCKED"`, **clear the token and redirect to login**. Check the `reason`, not the message text. Other `FORBIDDEN` errors (wrong role, see below) must **not** log the member out.
- **Wrong role** → `FORBIDDEN`, `"Allowed only for members with specific roles!"`. Hide the controls instead of relying on this error (e.g. no "Post a brief" button for creators).
- **Public operations with a bad token** (`getMember`, `getProduct`, `getProducts`, `getBrief`, `getComments`, …) don't fail: the caller is treated as a **guest**. So an expired token shows up as missing `meLiked`, `null` contact fields, and no access to one's own paused product, not as an error. If you see that while you think you are logged in, re-check the session with `getMe`.
- **Password change doesn't log out other sessions:** existing tokens stay valid until they expire (D-24).
- **No password recovery** in the MVP (D-24). Don't show a "Forgot password?" link, or link it to a support contact.

### 1.2 Error shape

Every GraphQL error has this shape (B14, B15):

```json
{
  "errors": [
    {
      "message": "Password must be at least 8 characters!; Phone number must be in international format, e.g. +998901234567 (8 to 15 digits)!",
      "extensions": {
        "code": "BAD_REQUEST",
        "validationErrors": [
          "Password must be at least 8 characters!",
          "Phone number must be in international format, e.g. +998901234567 (8 to 15 digits)!"
        ]
      }
    }
  ],
  "data": null
}
```

- `message` is **always a string**. In Nestar, validation failures only said `"Bad Request Exception"`.
- `extensions.code` is one of:

  | Code | Meaning | Default UI reaction |
  |---|---|---|
  | `BAD_REQUEST` | Input failed a rule (validation or business rule) | Show the message; for validation, show `validationErrors` next to the fields |
  | `GRAPHQL_VALIDATION_FAILED` | The query doesn't match the schema (unknown field or enum value, missing required argument), or is nested deeper than 8 fields (D-51) | A bug in the client: log it, show a generic error. Usually means a query still uses an old Nestar name |
  | `NOT_FOUND` | Missing, hidden, deleted, or not yours (see each page) | "Not found" page, or reload the list |
  | `CONFLICT` | Duplicate value (nick, phone, product title) | Show the message next to the field |
  | `UNAUTHENTICATED` | No / bad token, deleted member, failed login | Clear token, go to login (except on the login form itself) |
  | `FORBIDDEN` | Blocked member, or wrong role | Blocked: clear token, go to login. Role: show the message |
  | `TOO_MANY_REQUESTS` | Too many failed logins from this address for this nick (D-51) | On the login form: "wait a few minutes"; don't clear anything |
  | `INTERNAL_SERVER_ERROR` | Real server fault | Generic "something went wrong" |

- `extensions.reason` (D-33) is a machine-readable reason, present only on some errors. When it is there, branch on it instead of the message. Today there is one value:

  | `reason` | Code | Meaning | UI reaction |
  |---|---|---|---|
  | `MEMBER_BLOCKED` | `FORBIDDEN` | The member is blocked (any logged-in operation, `getMe`, or `login` with the correct password) | Clear token, show the "blocked" screen / go to login |

  More values may be added later; treat an unknown `reason` like no reason.

  ```json
  { "message": "You have been blocked!", "extensions": { "code": "FORBIDDEN", "reason": "MEMBER_BLOCKED" } }
  ```

- `extensions.validationErrors` is present **only** for validation failures. It holds one message per failed rule:
  - Built-in rules start with the field name, e.g. `"memberNick must be longer than or equal to 3 characters"`, `"productId must be a mongodb id"`. Map them to fields by that first word.
  - Custom rules have their own text and don't start with the field name: password, phone, Telegram and email messages (see 3.1). Map them by the exact message.
- Business errors (not validation) have **no** `validationErrors`, only `code`, `message` and sometimes `reason`. The message is the important part: many errors share a code (e.g. `BAD_REQUEST`), so the UI tells them apart by message. Keep the messages from the appendix as constants in one place.
- Sensitive values (passwords, tokens) are replaced with `***` in error messages (S15).

A minimal handler:

```ts
type GqlError = { message: string; extensions?: { code?: string; reason?: string; validationErrors?: string[] } };

function handleGqlError(err: GqlError) {
	const { code, reason } = err.extensions ?? {};
	if (code === 'UNAUTHENTICATED' || reason === 'MEMBER_BLOCKED') {
		auth.clear();
		router.push('/login');
		return;
	}
	if (err.extensions?.validationErrors) return showFieldErrors(err.extensions.validationErrors);
	showToast(err.message);
}
```

(Skip the redirect on the login form, where `UNAUTHENTICATED` just means wrong credentials.)

### 1.3 IDs

- Every id is a 24-character hex MongoDB ObjectId string (`_id`, `memberId`, `productId`, `briefId`, …).
- A malformed or empty id argument now returns `BAD_REQUEST` with `"<arg> must be a mongodb id"` (in `validationErrors` too), instead of `INTERNAL_SERVER_ERROR` (B18). E.g. `getProduct(productId: "abc")` → `"productId must be a mongodb id"`; `updateProduct` with a bad `_id` → `"_id must be a mongodb id"`.
- Auth and role errors come first: a guest calling a guarded operation with a bad id gets `UNAUTHENTICATED`, not `BAD_REQUEST`.
- **UI hint:** on detail pages that read the id from the URL (`/products/:id`), treat this `BAD_REQUEST` like `NOT_FOUND` and show the "not found" page.

### 1.4 Update semantics: leave out vs `null`

All `update*` mutations follow one rule (B11):

- **Leave a field out to keep it unchanged.** Don't send the whole object back with unchanged values set to `null`.
- **`null` clears an optional field.** Allowed for: `memberFullName`, `memberDesc`, `memberTelegram`, `articleImage`, `productDemoUrl`, `productPrice` (see 3.5), `briefBudget`, `briefDeadline`.
- **`null` on a required field is rejected** (`BAD_REQUEST`): `memberNick`, `memberImage`, `memberStatus`, `articleTitle`, `articleContent`, `articleStatus`, `commentContent`, `commentStatus`, `productStatus`, `productCategory`, `productPricing`, `productTitle`, `productTags`, `productDesc`, `briefCategory`, `briefStatus`, `briefTitle`, `briefContent`.
- `memberImage`: send `''` to remove the image (D-15), not `null`.

**UI hint:** build update inputs from the fields the user actually changed (a "dirty fields" diff), and map "cleared optional input" to `null`.

### 1.5 List queries

All list queries take `{ page, limit, sort?, direction?, search }`:

- `page` and `limit` must be whole numbers ≥ 1, and `limit` at most **100** (D-51; some lists allow fewer: history 50, notifications 50) → else `BAD_REQUEST`.
- `sort` must be one of the allowed values for that list (listed per page). An unknown or old Nestar sort (e.g. `propertyPrice`) → `BAD_REQUEST`.
- `direction`: `ASC` or `DESC`.
- `search` is required (send `{}` when there's no filter). `search.text` is at most 100 characters → else `BAD_REQUEST` (B16). Enum values inside `search` are checked too.
- The response is `{ list: [...], metaCounter: [{ total }] }`. `metaCounter` is an empty array when there are no results, so read the total as `metaCounter?.[0]?.total ?? 0`.

### 1.6 Money, images, dates

- **Money (D-65):** every amount has a currency, `USD` or `UZS`: `productCurrency`, `briefCurrency`, `offerCurrency` (enum `Currency`, never null, default `USD`). Show the amount in its own currency (`$49`, `590 000 soʻm`); never convert on display. `SUBSCRIPTION` product prices are **per month** (`$49 / month`).
  - A UZS amount must be a whole number → `BAD_REQUEST` `"Amounts in UZS must be whole numbers!"`.
  - The price filter (`pricesRange`), the price/budget sort and `budgetTotal` are in **USD**: UZS amounts are compared at the Central Bank rate. Say so next to the filter.
- **Images:**
  - Upload with `imageUploader(file, target)` / `imagesUploader(files, target)` (logged-in only). `target` is `"member"` or `"article"`; `"product"` (agents have no images since D-61) and the old `"property"` → `BAD_REQUEST`.
  - Only `jpg`, `jpeg`, `png` (`"Please provide jpg, jpeg or png images!"`). Max 10 MB (`BAD_REQUEST` `"Image must be at most 10 MB!"`, D-36, D-41), max 10 files per request. A file that is not a readable image → `BAD_REQUEST` `"The file is not a readable image!"`; over 50 megapixels → `BAD_REQUEST` `"Image must be at most 50 megapixels!"` (D-41). Every user mistake is `BAD_REQUEST`; only a server fault is `INTERNAL_SERVER_ERROR` `Upload failed!`. `imagesUploader` adds ` (file N: name)` to the message.
  - An uploaded image that no saved form uses is deleted after 24 h by a cleanup script (D-36): upload, then save the form.
  - The result is a path like `uploads/member/<uuid>.webp`; prefix it with the API origin to show it. Since D-41 every upload is stored as a WebP of at most 1600 px on its longer side, upright, without EXIF/GPS: a preview made from the local file can differ slightly from the stored image.
  - `memberImage` is `''` when the member has no picture: **show a placeholder** (D-15).
- **Dates** are ISO strings in UTC (`DateTime`). Show them in the viewer's time zone.

---

## 2. Rename and removal reference

Use this as a find-and-replace list for queries, fragments, types and route names.

### 2.1 Types and input types

| Nestar | AgentsHub |
|---|---|
| `Property`, `Properties` | `Product`, `Products` |
| `PropertyInput`, `PropertyUpdate` | `ProductInput`, `ProductUpdate` |
| `PropertiesInquiry` (search `PIsearch`) | `ProductsInquiry` (search `PIsearch`, same name) |
| `AgentPropertiesInquiry` (search `APISearch`) | `CreatorProductsInquiry` (search `CPISearch`) |
| `AllPropertiesInquiry` (search `ALPISearch`) | `AllProductsInquiry` (search `ALPISearch`, same name) |
| `AgentsInquiry` (search `AISearch`) | `CreatorsInquiry` (search `CRISearch`, only `text`) |
| `PropertyStatus` | `ProductStatus` |
| — | new: `Brief`, `Briefs`, `BriefInput`, `BriefUpdate`, `BriefsInquiry` (`BISearch`), `MyBriefsInquiry` (`MBISearch`), `AllBriefsInquiry` (`ALBISearch`), `BriefStatus` |
| — | new: `AgentCategory`, `ProductPricing`, `ChangePasswordInput` |

### 2.2 Fields

| Nestar | AgentsHub |
|---|---|
| `propertyStatus`, `propertyTitle`, `propertyPrice`, `propertyViews`, `propertyLikes`, `propertyComments`, `propertyRank`, `propertyImages`, `propertyDesc` | `productStatus`, `productTitle`, `productPrice` (now **nullable**, see 3.4), `productViews`, `productLikes`, `productComments`, `productRank`, `productDesc` (`productImages` was removed in D-61) |
| `propertyType`, `propertyLocation`, `propertyAddress`, `propertySquare`, `propertyBeds`, `propertyRooms`, `propertyBarter`, `propertyRent`, `soldAt`, `constructedAt` | **removed** (D-10) |
| — | new on `Product`: `productCategory: AgentCategory!`, `productPricing: ProductPricing!`, `productDemoUrl: String`, `productTags: [String!]` |
| `Member.memberProperties` | `memberProducts` |
| `Member.memberAddress` | **removed** |
| — | new on `Member`: `memberBriefs: Int!`, `memberEmail: String`, `memberTelegram: String` (contacts are `null` for guests, see 3.1) |
| `MemberUpdate.memberPassword`, `MemberUpdateByAdmin.memberPassword` | **removed**; use `changePassword` (D-24) |
| `MemberUpdateByAdmin.memberType` | **removed**; the type never changes (D-14) |
| search inputs: `locationList`, `typeList`, `roomsList`, `bedsList`, `options`, `squaresRange` | **removed**; new `categoryList`, `pricingList`, `tagList` (see 3.3) |
| search `pricesRange: { start: Int, end: Int }` | `pricesRange: { start: Float!, end: Float! }` |
| `search.propertyStatus` | `search.productStatus` |
| `AISearch.memberStatus`, `AISearch.memberType` | **removed** from `CRISearch` (B16) |
| `CommentsInquiry.search: { commentRefId }` | `search: { commentRefId, commentGroup }`; `commentGroup` is required |

### 2.3 Enums

| Enum | Nestar | AgentsHub |
|---|---|---|
| `MemberType` | `USER`, `AGENT`, `ADMIN` | `USER`, `CREATOR`, `ADMIN` |
| `ProductStatus` (was `PropertyStatus`) | `ACTIVE`, `SOLD`, `DELETE` | `ACTIVE`, `PAUSED`, `DELETE` |
| `CommentGroup` | `MEMBER`, `ARTICLE`, `PROPERTY` | `MEMBER`, `ARTICLE`, `PRODUCT`, `BRIEF` |
| `PropertyType`, `PropertyLocation` | real-estate values | **removed** |
| `AgentCategory` (new, products and briefs, D-09) | — | `CUSTOMER_SUPPORT`, `SALES`, `MARKETING`, `CONTENT`, `DATA_ANALYSIS`, `AUTOMATION`, `EDUCATION`, `OTHER` |
| `ProductPricing` (new, D-03) | — | `FREE`, `ONE_TIME`, `SUBSCRIPTION`, `CUSTOM` |
| `BriefStatus` (new) | — | `OPEN`, `CLOSED`, `DELETE` |

Unchanged: `MemberStatus` (`ACTIVE`, `BLOCK`, `DELETE`), `MemberAuthType`, `CommentStatus`, `BoardArticleCategory`, `BoardArticleStatus`, `Direction`. The like / view groups are not in the GraphQL schema; nothing to change in the client.

Suggested labels: `CUSTOMER_SUPPORT` "Customer support", `DATA_ANALYSIS` "Data analysis", `ONE_TIME` "One-time", `CUSTOM` "Custom quote", and so on.

### 2.4 Operations

| Nestar | AgentsHub | Who |
|---|---|---|
| `createProperty` | `createProduct` | CREATOR |
| `getProperty(propertyId)` | `getProduct(productId)` | everyone |
| `updateProperty` | `updateProduct` | CREATOR, owner |
| `getProperties` | `getProducts` | everyone |
| — | `getProductFacets(input: PIsearch): ProductFacets` | everyone (D-43) |
| `getAgentProperties` | `getCreatorProducts` | CREATOR (own products) |
| `likeTargetProperty(propertyId)` | `likeTargetProduct(productId)` | logged in |
| `getAllPropertiesByAdmin` | `getAllProductsByAdmin` | ADMIN |
| `updatePropertyByAdmin` | `updateProductByAdmin` | ADMIN |
| `removePropertyByAdmin(propertyId)` | `removeProductByAdmin(productId)` | ADMIN |
| `getAgents(input: AgentsInquiry)` | `getCreators(input: CreatorsInquiry)` | everyone |
| — | `getCreatorFacets(input: CRISearch): CreatorFacets`, `getCreatorStats: CreatorStats` | everyone (D-45) |
| `getFavorities`, `getVisited` | same names, now return `Products` | logged in |
| — | `getMe: Member!` | logged in (D-33) |
| — | `getProfileVisitors(input: OrdinaryInquiry): ProfileVisitors` | USER, CREATOR (D-42) |
| — | `changePassword(input: ChangePasswordInput!): Member!` (with `accessToken`, D-68) | logged in |
| — | `createBrief`, `updateBrief`, `getMyBriefs` | USER |
| — | `getBrief(briefId)`, `getBriefs` | everyone |
| — | `getBriefFacets(input: BISearch): BriefFacets`, `getOpenBriefStats: OpenBriefStats` | everyone (D-44) |
| — | `saveBrief(briefId)`, `unsaveBrief(briefId)`, `getSavedBriefs(input: OrdinaryInquiry)` | USER, CREATOR (D-47) |
| — | `createOffer`, `updateOffer`, `withdrawOffer(offerId)`, `getMyOffers`, `getMyInvites` | CREATOR (D-48) |
| — | `acceptOffer(offerId)`, `declineOffer(offerId)`, `getBriefOffers`, `inviteCreator(briefId, creatorId)` | USER, the brief's owner (D-48) |
| — | `getOffer(offerId)` | the offer's creator, the brief's owner, ADMIN (D-48) |
| — | `openConversation(offerId)` | USER, the brief's owner (D-49) |
| — | `getConversation`, `getOfferConversation`, `getMyConversations`, `getChatUnreadCount`, `getMessages`, `sendMessage`, `markConversationRead` | the conversation's two members (D-49) |
| — | `getConversationsByAdmin`, `lockConversationByAdmin` | ADMIN (D-49) |
| — | `getAllBriefsByAdmin`, `updateBriefByAdmin`, `removeBriefByAdmin(briefId)` | ADMIN |
| — | `getArticleFacets(input: BAISearch): ArticleFacets`, `getCommunityStats: CommunityStats` | everyone (D-46) |

Everything else keeps its name: `signup`, `login`, `getMember`, `updateMember`, `likeTargetMember`, `getAllMembersByAdmin`, `updateMemberByAdmin`, `imageUploader`, `imagesUploader`, board article, comment and follow operations. Their rules changed in places; see the pages.

`sayHello`, `checkAuth` and `checkAuthRoles` were removed in Step 13a. Use `getMe` to check the session.

### 2.5 Sort values

| List | Allowed `sort` values (default `createdAt`; with a search `text` on `getProducts` / `getBriefs`, `relevance`) |
|---|---|
| Products (`getProducts`, `getCreatorProducts`, `getAllProductsByAdmin`) | `relevance` (D-52, see 3.3), `createdAt`, `updatedAt`, `productLikes`, `productViews`, `productRank`, `productPrice` |
| Creators (`getCreators`) | `createdAt`, `updatedAt`, `memberLikes`, `memberViews`, `memberRank`, `memberProducts`, `memberFollowers`, `creatorProducts`, `creatorName` (D-45) |
| Members (`getAllMembersByAdmin`) | `createdAt`, `updatedAt`, `memberLikes`, `memberViews` |
| Briefs (`getBriefs`, `getMyBriefs`, `getAllBriefsByAdmin`) | `relevance` (D-52), `createdAt`, `updatedAt`, `briefViews`, `briefComments` (D-44), `briefBudget`, `briefDeadline` |
| Board articles | `createdAt`, `updatedAt`, `articleLikes`, `articleViews`, `articleComments` (D-46) |
| Comments | `createdAt`, `updatedAt` |

Old values (`propertyLikes`, `propertyViews`, `propertyRank`, `propertyPrice`, `memberProperties`) → `BAD_REQUEST`.

---

## 3. Pages

### 3.1 Signup, login and member profile

**Operations**

| Old | New | Notes |
|---|---|---|
| `signup` | `signup` | `memberType` required, `USER` or `CREATOR` only (D-14) |
| `login` | `login` | one error message (D-27), see 1.1 |
| `getMember(memberId)` | same | public; contact fields only for logged-in members |
| — | `getMe` | logged in; your own member with your contacts (D-33) |
| `updateMember(input)` with `memberPassword` | `updateMember(input)` without it | sending `memberPassword` → `GRAPHQL_VALIDATION_FAILED` |
| — | `changePassword(input: { currentPassword, newPassword })` | logged in (D-24) |
| `likeTargetMember(memberId)` | same | logged in |
| — | `requestSignupCode(input: { channel, target })` | guest; D-68, see below |
| — | `requestPasswordReset(input: { memberNick })` | guest; D-68 "Forgot password?", see below |
| — | `verifyPasswordResetCode(input: { memberNick, verificationCode })` | guest |
| — | `resetPassword(input: { verificationToken, newPassword })` | guest; returns the member with `accessToken` |
| — | `verifySignupCode(input: { channel, target, verificationCode })` | guest; D-68, see below |
| — | `requestChannelChangeCode(input: { channel, target, currentPassword })` | logged in; D-68 step 5, see below |
| — | `changeVerifiedChannel(input: { channel, target, verificationCode })` | logged in; returns the member |

**Verification codes (D-68, step 1 of the plan; signup does not ask for them yet)**

- `channel`: `TELEGRAM` (target = phone number in E.164, the code arrives in the Telegram app) or `EMAIL`.
- `requestSignupCode` → `{ channel, maskedTarget, resendAfterSec, expiresInSec }`. Show "Code sent to +99890\*\*\*67", a countdown of `resendAfterSec` (60) before "Send again", and that the code works `expiresInSec` (300).
- `verifySignupCode` → `{ verificationToken, expiresInSec }`. Keep the token for the signup step (900 s).
- Errors:
  - `BAD_REQUEST` `"Phone number must be in international format…"` / `"Please provide a valid email…"`: the target doesn't fit the channel.
  - `BAD_REQUEST` `"This phone number is not on Telegram. Choose email instead!"`: offer the email channel.
  - `BAD_REQUEST` `"Wrong or expired code. Check it or request a new one!"`: also after 5 wrong codes, when the code is gone.
  - `TOO_MANY_REQUESTS` `"Wait a minute before requesting a new code!"` / `"Too many codes requested. Try again later!"`.
  - `SERVICE_UNAVAILABLE` `"Codes cannot be sent right now. Try again later!"`.

**Password reset (D-68 step 4)**

- A "Forgot password?" link on the login page opens three steps: nick → code → new password (+ confirm).
- `requestPasswordReset` → `{ resendAfterSec, expiresInSec }`, always the same, also for an unknown nick (D-27). Say: "If this account has a confirmed phone number or email, we sent a code there (in Telegram or by email)". Count down `resendAfterSec` before "Send again".
- `verifyPasswordResetCode` → `{ verificationToken, expiresInSec }`; a wrong code and an unknown nick both answer `BAD_REQUEST` `"Wrong or expired code. Check it or request a new one!"`.
- `resetPassword` → the member with `accessToken`: start the session with it. `BAD_REQUEST` `"Your verification has expired. Verify again!"` → back to step 1. The D-26 password errors apply to `newPassword`.

**Changing the phone number or email (D-68 step 5)**

- Settings has a "Phone and email" section: both rows, with "confirmed" (`memberPhoneVerified` / `memberEmailVerified`) and which one reset codes go to (the `memberAuthType` channel if verified, else the other verified one). "Change" / "Add" opens: new value + current password → code → confirm.
- `requestChannelChangeCode` → `VerificationCodeSent` like signup. Errors besides the signup ones: `BAD_REQUEST` `"Wrong password, try again!"` (under the password field), `BAD_REQUEST` `"This phone number or email is already confirmed on your account!"` (under the value).
- `changeVerifiedChannel` → the member: request `_id memberAuthType memberPhone memberPhoneVerified memberEmail memberEmailVerified` so Apollo updates `Member:<id>`. The channel becomes `memberAuthType`: reset codes go there now. The session goes on (no new token). `CONFLICT` `"An account with this phone number or email already exists…"`: another member confirmed it; say "Choose another one", not "log in".
- The code is bound to the member who asked for it; "Send again" sends the password again.
- D-68 step 6: when `getMe` has neither `memberPhoneVerified` nor `memberEmailVerified`, show a notice on dashboard pages (not on Settings) that a forgotten password can't be reset, with a link to "Phone and email". Admin → Members marks unconfirmed values.

**Fields**

- `memberProperties` → `memberProducts`. New `memberBriefs`. `memberAddress` removed.
  - `memberProducts` counts the creator's `ACTIVE` **and** `PAUSED` products (D-16), so it can be higher than the number of products a visitor sees on the profile. Label it "Products", not "Live products".
  - `memberBriefs` counts `OPEN` + `CLOSED` briefs (D-30).
- **Contacts: `memberTelegram` (D-07, D-23); private: `memberPhone`, `memberEmail` (D-68).**
  - `memberTelegram` is the only contact other members see. It is `null` for guests, and for a token whose member is blocked or deleted.
  - `memberPhone` and `memberEmail` are the verified signup identity: only the member themself (`getMe`) and admins get them; everyone else gets `null`. Never show them on profiles, products or briefs.
  - `updateMember` / `updateMemberByAdmin` no longer take `memberPhone` or `memberEmail` (→ `GRAPHQL_VALIDATION_FAILED`); changing them goes through a code to the new one (D-68 step 5, above).
  - `memberPhoneVerified` / `memberEmailVerified` (`Boolean`, D-68): whether the value was proven with a code; same visibility as the value (`null` for everyone else). A member from before D-68 may have an unverified `memberPhone`.
  - They are `null` in the `signup` and `login` responses, because those requests have no token yet. After login, load your own profile with `getMe` (with the new token) to get them.
  - `updateMember` returns them (the request has a token).
  - The API enforces this; don't rely on hiding them in the UI only.
  - **UI:** on a profile, product or brief page, if the viewer is a guest show "Log in to see contact details" instead of the contacts. For a logged-in viewer, `null` means the member hasn't added a Telegram username. Show it as `@name` linking to `https://t.me/<name>` (D-59).
- **Phone format (D-25):** E.164 only: `+`, country code (no leading 0), digits only, 8–15 digits in total, e.g. `+998901234567`.
  - Applies to the phone number in `requestSignupCode` (D-68). There spaces and dashes are removed for you.
- **Telegram format (D-59):** `memberTelegram` is a username without `@`: Latin letters, digits and `_`, 5–32 characters, starting with a letter. Accept `@name` or a `t.me/name` link in the input and send the bare name; show `@name` and link to `https://t.me/name`.
  - The API doesn't reformat: no spaces, dashes or brackets. Normalize in the form before sending (strip spaces and dashes), or use a phone input that outputs E.164.
  - Members from the Nestar dev data may still have stored local numbers (`010…`). They can log in, but must enter an E.164 number the next time they update their phone. Don't pre-validate the stored value on load.
- **Email:** valid email, at most 254 characters.
- **`memberDesc`:** at most 500 characters (Step 13a, D-35); `null` clears it.
- **`memberRankPosition`** (nullable `Int`, Step 13a, D-37): the creator's place in the nightly ranking, 1 = top; `null` when not ranked. Show it as "#n".
- **`likeTargetMember`** returns `meLiked` for the caller: one entry after a like, `[]` after an unlike (D-37).
- **Passwords (D-26):**
  - New passwords (`signup.memberPassword`, `changePassword.newPassword`): at least **8 characters**, at most **72 bytes** in UTF-8, no composition rules (no "must contain a digit"). 72 bytes is fewer characters for non-Latin text (e.g. 36 Cyrillic letters, 18 emoji).
  - `login.memberPassword` and `changePassword.currentPassword`: only non-empty, so old 5–7 character passwords still log in. **Don't** apply the 8-character rule on the login form.
  - Client-side check: `password.length >= 8 && new TextEncoder().encode(password).length <= 72`.
- Other limits: `memberNick` 3–20 (D-70), `memberFullName` 3–100.

**Errors**

| Operation | Code | Message | UI |
|---|---|---|---|
| `signup`, `updateMember` | `CONFLICT` | `Already used member nick or phone` | show under nick / phone |
| `signup`, `changePassword` | `BAD_REQUEST` | `Password must be at least 8 characters!` / `Password must be at most 72 bytes (…)!` | under the password field |
| `signup`, `updateMember` | `BAD_REQUEST` | `Phone number must be in international format, …` | under phone |
| `updateMember` | `BAD_REQUEST` | `Telegram username must be 5 to 32 Latin letters, …` / `Please provide a valid email of at most 254 characters!` | under the field |
| `login` | `UNAUTHENTICATED` | `Wrong member nick or password!` | one generic message |
| `login` | `TOO_MANY_REQUESTS` | `Too many failed logins. Try again in a few minutes!` | "try again later"; the form stays filled (D-51) |
| `login`, `getMe` | `FORBIDDEN` | `You have been blocked!` (`reason: MEMBER_BLOCKED`) | "Your account is blocked" screen |
| `getMe` | `UNAUTHENTICATED` | `Bearer Token is not provided!` / `You are not authenticated, please login first!` | log out |
| `changePassword` | `BAD_REQUEST` | `Wrong password, try again!` | under "current password" |
| `changePassword` | `BAD_REQUEST` | `New password must be different from the current password!` | under "new password" |
| `updateMember`, `changePassword` | `UNAUTHENTICATED` | `You are not authenticated, please login first!` | blocked or deleted meanwhile: log out |
| `getMember`, `likeTargetMember` | `NOT_FOUND` | `No data found!` | missing or deleted member |

**UI hints**

- Change password is a separate form (current + new + confirm), not a field in "edit profile".
  - **D-68:** `changePassword` returns the member with a fresh `accessToken`. Store it at once and use it from now on: every token issued before the change (other devices, and this one's old token) answers `UNAUTHENTICATED` from now on.
  - The member's open WebSockets are closed with code `4001` ("Session ended"). Reconnect with the token you hold now (read it again at reconnect time, don't reuse the one the socket was opened with).
- A blocked member's profile is still readable (`getMember` returns `ACTIVE` and `BLOCK` members). Only deleted members are `NOT_FOUND`.
- Show a "Creator" or "User" badge from `memberType`.

### 3.2 Creators list

**Operations:** `getAgents(input: AgentsInquiry)` → `getCreators(input: CreatorsInquiry)`. Public.

**Fields**

- `search` (`CRISearch`): `text` (max 100; nick, full name, bio and the creator's ACTIVE agent titles, D-45), `categoryList` (creators with an ACTIVE agent in one of them), `withAgentsOnly`, `followingOnly` (the caller's follows; empty for guests). `memberStatus` / `memberType` were removed → `GRAPHQL_VALIDATION_FAILED` if sent (B16). It always returns only active creators.
- Sorts: `memberProducts` (ACTIVE + PAUSED, D-16), `creatorProducts` (ACTIVE agents only: use this one for "most agents"), `memberFollowers`, `creatorName` (full name, or nick without one; send `direction: ASC` for A–Z). `memberRank` is the creator ranking computed nightly from likes and views, not from the product count (D-22).
- Extra fields per creator, `getCreators` only (D-45): `memberActiveProducts` (ACTIVE agents: show this on public cards, it matches `/agents`), `memberCategories` (the categories they build in, the best-ranked agent's first: use it for the card color and specialty tags), `memberTopProducts { _id productTitle productCategory productPricing productPrice }` (the 2 best-ranked ACTIVE agents), `meFollowed`.
- `memberRankPosition` is the creator's place in the nightly ranking (#1 = top), the same whatever the sort; `null` when not ranked yet.

**UI hints:** rename "Agents" to "Creators" in navigation, routes and copy. Creator cards show `memberProducts`, not `memberProperties`.

### 3.3 Product list (marketplace)

**Operations:** `getProperties` → `getProducts(input: ProductsInquiry!)`. Public. Returns only `ACTIVE` products (never paused or deleted).

**Filters** (`search: PIsearch`):

| Field | Type | Meaning |
|---|---|---|
| `categoryList` | `[AgentCategory!]` | any of these categories |
| `pricingList` | `[ProductPricing!]` | any of these pricing models |
| `pricesRange` | `{ start: Float!, end: Float! }`, both ≥ 0 | price between start and end. **Only matches `ONE_TIME` and `SUBSCRIPTION` products**, because free and custom products have no price (D-03). With `pricingList`, only the overlap is matched (e.g. `pricingList: [FREE]` + a range → no results) |
| `tagList` | `[String!]`, max 10 | products that have **all** these tags. Tags are compared trimmed and lowercased |
| `text` | `String`, max 100 | search by meaning and by words (D-52, D-53): agents close to what was typed or with its words in the title, tags or description, plus any title containing it. If the server can rank neither way, title search |
| `memberId` | id | one creator's products (used on the creator's profile) |
| `periodsRange` | `{ start: DateTime!, end: DateTime! }` | created between |

Removed (D-10): `locationList`, `typeList`, `roomsList`, `bedsList`, `options`, `squaresRange`.

**Sorts:** see 2.5. `sort: productPrice` puts products **without a price last** in both directions. Ties are broken by newest first.

**Relevance (D-52):** with a `text`, leave `sort` out or send `relevance` to list the best matches first (title matches, then by meaning and words fused, D-53); send another sort to order the same matches by it. Without a `text`, `relevance` means newest first. Offer a "Best match" sort option while there is a text, selected by default. The search costs a provider call per new text: send it on submit or after a pause in typing (~400 ms), not on every key.

**Errors**

- `BAD_REQUEST` `"Price range start must not be greater than its end!"` (`start > end`). Validate in the form too.
- `BAD_REQUEST` for unknown enum values, a malformed `memberId`, `text` over 100 characters, more than 10 tags, negative prices.

**UI hints**

- Replace the real-estate filter panel with: category checkboxes, pricing checkboxes, a price slider (disable or explain it when only `FREE` / `CUSTOM` is selected), a tag input, and a search box.
- Product cards: title, first image, category, pricing badge, price (see 3.4 for `null`), likes / views.
- Remove "sold" badges, map views, beds/rooms icons and the barter/rent toggles.

### 3.4 Product detail

**Operations:** `getProperty(propertyId)` → `getProduct(productId)`. Public. `likeTargetProduct(productId)` (logged in).

**Fields**

- `productPrice` is now **nullable** (`Float`, was `Float!`). It is `null` for `FREE` and `CUSTOM` products (D-03). Typed clients must handle `null`.

  | `productPricing` | `productPrice` | Show |
  |---|---|---|
  | `FREE` | `null` | "Free" |
  | `CUSTOM` | `null` | "Custom quote" / "Contact for price" |
  | `ONE_TIME` | > 0 | `$49` |
  | `SUBSCRIPTION` | > 0 | `$49 / month` |

- `productDemoUrl` (optional): a "Try the demo" link. It's an external URL: open it in a new tab with `rel="noopener noreferrer"`.
- `productTags`: show as chips; clicking a tag can open the list filtered by `tagList: [tag]`.
- `productCategory`: show the label; link to the list filtered by category.
- `memberData`: the creator. Its contacts are `null` for guests (see 3.1). This is the "contact the creator" box: there is no in-app offer or message (D-08).
- `meLiked`: present for logged-in viewers.
- `productRankPosition` (nullable `Int`, Step 13a, D-37): the place in the nightly ranking, 1 = top; `null` when not ranked. Use it for "#n" badges instead of the position in the loaded page.

**Visibility (D-16)**

- Everyone sees `ACTIVE` products.
- A `PAUSED` product is returned **only to its owner and to admins**. Everyone else gets `NOT_FOUND` `"No data found!"`, the same as for deleted or missing products. Deleted products are hidden from admins here too (they use the admin list).
- Views are counted only for logged-in viewers who are not the owner, once per member, and never on a paused product.

**Errors**

- `getProduct`: `NOT_FOUND` `"No data found!"` → "This product is no longer available" page. This happens for old links and shared URLs of paused products. A malformed id → `BAD_REQUEST` (treat as not found, 1.3).
- `likeTargetProduct`: `NOT_FOUND` when the product is missing or not `ACTIVE`.

**UI hints**

- When the owner views their own paused product: show a "Paused, not visible to others" banner, and **hide like and comment controls** (likes and comments are rejected on paused products).
- Because likes are rejected while paused, a member can't unlike a paused product. It also disappears from their favorites until it's resumed.

### 3.5 Creator dashboard (my products, create / edit)

**Operations**

| Old | New | Who |
|---|---|---|
| `getAgentProperties(input: AgentPropertiesInquiry)` | `getCreatorProducts(input: CreatorProductsInquiry!)` | CREATOR; always the caller's own products |
| `createProperty` | `createProduct(input: ProductInput!)` | CREATOR |
| `updateProperty` | `updateProduct(input: ProductUpdate!)` | CREATOR, owner |
| `imagesUploader(target: "property")` | `imagesUploader(target: "product")` | logged in |

**My products list** (`getCreatorProducts`)

- Returns the caller's `ACTIVE` and `PAUSED` products. `search` (`CPISearch`) has the same filters as 3.3 except `memberId`, plus `productStatus` (`ACTIVE` or `PAUSED`; `DELETE` → `BAD_REQUEST`).
- **UI:** a "Paused" badge on paused products, and status tabs (All / Active / Paused).

**Create / edit form**

| Field | Create | Rule |
|---|---|---|
| `productTitle` | required | 3–100 characters; unique per creator |
| `productCategory` | required | `AgentCategory` |
| `productPricing` | required | `ProductPricing` |
| `productPrice` | depends on pricing | see the D-03 table below |
| `productDesc` | required | 20–3000 characters |
| `productDemoUrl` | optional | `http://` or `https://` URL, max 500 |
| `productTags` | optional | max 10 tags, each 1–30 characters with at least one non-space character. The API trims, lowercases and de-duplicates them; show the returned tags |

**Price rule (D-03).** The server checks the **final** pricing/price pair (stored values merged with your input):

| Pricing | Price | Result |
|---|---|---|
| `FREE`, `CUSTOM` | not sent / `null` | OK; price stored as `null` |
| `FREE`, `CUSTOM` | any number | `BAD_REQUEST` `"Price is not allowed for FREE and CUSTOM pricing!"` |
| `ONE_TIME`, `SUBSCRIPTION` | > 0 | OK |
| `ONE_TIME`, `SUBSCRIPTION` | missing, `null` or ≤ 0 | `BAD_REQUEST` `"Price greater than 0 is required for ONE_TIME and SUBSCRIPTION pricing!"` |

On update:

- Leave `productPrice` out to keep the stored price; send `null` to clear it.
- Switching to `FREE` / `CUSTOM` **without** sending a price clears the stored price automatically. Sending a price with them is an error.
- Switching to `ONE_TIME` / `SUBSCRIPTION` needs a price, unless one is already stored.

**Form logic:** show the price input only when pricing is `ONE_TIME` or `SUBSCRIPTION` (label "Price per month" for subscriptions, next to a currency select (`productCurrency`)). When the user switches to `FREE` / `CUSTOM`, don't send `productPrice` at all.

**Status: pause, resume, delete (D-16, D-29)**

Send `updateProduct({ _id, productStatus })`:

| From | To | Allowed |
|---|---|---|
| `ACTIVE` | `PAUSED` | yes (pause) |
| `PAUSED` | `ACTIVE` | yes (resume) |
| `ACTIVE` / `PAUSED` | `DELETE` | yes (final, can't be undone) |
| same as current | same | yes, no change |
| anything else | — | `BAD_REQUEST` `"Product status can only change between ACTIVE and PAUSED, or to DELETE!"` |

- A paused product's other fields can be edited.
- Pausing hides the product from the marketplace, profiles, rankings and other members' favorites / visited lists; likes, views and comments stop. Resuming brings it back. Show this in a confirm dialog.
- `memberProducts` changes only on create and delete, never on pause / resume.
- An admin can also pause, resume or delete your product (D-29). An owner can resume a product an admin paused.

**Errors**

| Code | Message | When / UI |
|---|---|---|
| `CONFLICT` | `A product with this title already exists for this creator!` | duplicate title; show under the title |
| `BAD_REQUEST` | price messages above | show under the price field |
| `BAD_REQUEST` | status change message above | shouldn't happen if buttons follow the table |
| `NOT_FOUND` | `Update failed!` | product deleted, not yours, missing, or changed meanwhile (e.g. deleted in another tab). Reload the list |
| `FORBIDDEN` | `Allowed only for members with specific roles!` | a USER opened the dashboard; hide it for non-creators |
| `BAD_REQUEST` | `Please provide jpg, jpeg or png images!` | image upload |

### 3.6 Brief list and brief detail

Briefs are new: a USER describes an AI agent they need, and creators answer with an offer (3.6a, D-48) or contact them off-platform.

**Operations**

- `getBriefs(input: BriefsInquiry!)`: public, guests included.
- `getBrief(briefId)`: public, guests included.

**List** (`getBriefs`)

- Returns only `OPEN` briefs by default. `search.briefStatus: CLOSED` lists closed ones instead; `DELETE` → `BAD_REQUEST` `"No data found!"`.
- Filters (`BISearch`): `categoryList`, `budgetTypeList` (`FIXED`, `OPEN_TO_OFFERS`; D-44), `text` (max 100; by meaning plus titles, D-52, as in 3.3), `memberId` (one user's briefs, for their profile), `briefStatus`, `hidePastDeadline` (D-44: leaves out `OPEN` briefs whose deadline has passed).
- Sorts: `relevance` (D-52: the default with a `text`, as in 3.3), `createdAt` (default without one), `updatedAt`, `briefViews`, `briefComments` (ties by views), `briefBudget`, `briefDeadline`. Briefs **without** a budget / deadline are always listed last, in both directions. `briefDeadline` `ASC` lists upcoming deadlines (soonest first), then passed ones, then none (D-44).

**Fields** (`Brief`)

| Field | Notes |
|---|---|
| `briefTitle` | 3–100 characters |
| `briefContent` | 20–3000 characters; plain text |
| `briefCategory` | `AgentCategory` (same as products) |
| `briefStatus` | `OPEN`, `CLOSED`, `DELETE` |
| `briefBudget` | nullable `Float`, in `briefCurrency`. `null` → show "Open to offers" (D-04) |
| `briefCurrency` | `USD` or `UZS` (D-65) |
| `briefDeadline` | nullable `DateTime`. `null` → "No deadline". A deadline can be in the past on an `OPEN` brief: briefs are **not** closed automatically (D-05). Show "Deadline passed" |
| `briefViews`, `briefComments` | counters |
| `closedAt`, `deletedAt` | nullable dates |
| `memberData` | the user who posted it; contacts `null` for guests |
| `meSaved` | D-47: `true` / `false` for a logged-in `USER` or `CREATOR` on `getBrief`, `getBriefs` and `getSavedBriefs`; `null` for guests, admins and the other lists |
| `briefOffers` | D-48: `Int!`, `PENDING` + `ACCEPTED` offers; everyone sees the number ("7 offers"), never the offers |
| `meOffer`, `meInvited` | D-48: for a logged-in `CREATOR` on `getBrief` only: their own offer on this brief (or `null`) and whether the owner invited them. `null` for everyone else and on every list |

Briefs have no likes (`meLiked` doesn't exist on `Brief`); members save them instead (D-47, see 3.9).

**Visibility (D-30)**

- `OPEN` and `CLOSED` briefs are readable by everyone through `getBrief`, so links keep working after a brief is closed.
- `DELETE` briefs are hidden from everyone, owner included → `NOT_FOUND` `"No data found!"`.
- A view is counted only on an `OPEN` brief, for a logged-in viewer who isn't the owner, once per member.

**UI hints**

- A **"Closed" badge** on closed briefs (list and detail), with `closedAt` as "Closed on …".
- On a closed brief: show its comments, but **no comment box** (see 3.8).
- "Contact" box from `memberData` (logged-in only, 3.1). For a creator, this is how they respond to a brief.
- A "Post a brief" button only for logged-in `USER` members.

### 3.6a Offers and invites (D-48)

A creator answers a brief with an **offer** (price, days, message, optionally one of their agents). The brief's owner accepts or declines it, and can **invite** a creator to send one. No payments: money still changes hands off the platform.

**Operations**

| Operation | Who | Returns |
|---|---|---|
| `createOffer(input: OfferInput!)` | CREATOR | `Offer`. Also "send again" (see below) |
| `updateOffer(input: OfferUpdate!)` | the offer's creator | `Offer` |
| `withdrawOffer(offerId)` | the offer's creator | `Offer` |
| `getMyOffers(input: MyOffersInquiry!)` | CREATOR | `Offers` with `briefData` (+ its `memberData`) and `productData` |
| `getMyInvites(input: OrdinaryInquiry!)` | CREATOR | `Invites` with `briefData` and `userData` |
| `acceptOffer(offerId)`, `declineOffer(offerId)` | the brief's owner | `Offer` |
| `getBriefOffers(input: BriefOffersInquiry!)` | the brief's owner | `Offers` with `creatorData`, `productData`, `invited` |
| `inviteCreator(briefId, creatorId)` | the brief's owner | `Invite` |
| `getOffer(offerId)` | the offer's creator, the brief's owner, an admin | `Offer` with `briefData`, `creatorData`, `productData` |

A wrong role → `FORBIDDEN` `"Allowed only for members with specific roles!"`. Someone else's offer or brief → `NOT_FOUND` `"No data found!"` (the same as a missing one).

**The offer form** (`OfferInput`; `OfferUpdate` takes the same fields, all optional, plus `_id`)

| Field | Rule |
|---|---|
| `briefId` | an `OPEN` brief. `CLOSED` → `BAD_REQUEST` `"This brief is not open for offers!"`; deleted / missing → `NOT_FOUND` |
| `offerPrice` | `Float`, > 0 → else `"Price must be greater than 0!"` |
| `offerCurrency` | optional `USD` / `UZS`, default `USD` (D-65); preselect the brief's currency |
| `offerDeliveryDays` | whole days, 1–365 |
| `offerMessage` | 20–2000 characters **after trimming**; stored trimmed; plain text |
| `productId` | optional: one of the caller's `ACTIVE` agents → else `"The agent must be one of your active agents!"`. In `updateOffer`, `null` detaches it |

**Statuses** (`offerStatus`)

| From | To | Who | Operation |
|---|---|---|---|
| `PENDING` | `ACCEPTED` | owner | `acceptOffer` (also needs the brief still `OPEN`) |
| `PENDING` | `DECLINED` | owner | `declineOffer` |
| `PENDING` | `WITHDRAWN` | creator | `withdrawOffer` |
| `PENDING` | `EXPIRED` | time | 14 days after it was last sent or edited (`expiresAt`) |
| `PENDING` | `DECLINED` (`offerCloseReason: BRIEF_CLOSED`) | the brief | the owner closes or deletes the brief |
| `WITHDRAWN` / `EXPIRED` | `PENDING` | creator | `createOffer` again: the **same** offer (`_id`) comes back |
| `DECLINED` with `BRIEF_CLOSED` | `PENDING` | creator | `createOffer` again, once the owner reopened the brief |

`ACCEPTED` and `DECLINED` (by the owner) are final. Anything else → `BAD_REQUEST` `"This offer can no longer be changed this way!"`.

- **One offer per creator and brief.** `createOffer` while yours is `PENDING` → `BAD_REQUEST` `"You already have a pending offer on this brief: edit it instead!"`: use `updateOffer`. Use `Brief.meOffer` on the detail page to choose between "Send offer", "Edit / Withdraw" and "Send again".
- **Several offers can be accepted** (Upwork style). Accepting doesn't close the brief; the owner closes it when done.
- **Expiry is live:** a `PENDING` offer past `expiresAt` is already answered as `EXPIRED` (with `expiresAt: null`), before the nightly job stores it. Accept / decline / edit / withdraw on it → `BAD_REQUEST` `"This offer has expired!"`. Show "Expires in N days" from `expiresAt`; editing restarts it.
- **Limits:** 20 offers sent or re-sent per creator, 20 invites per owner, in 24 hours → `"You can send at most 20 offers in 24 hours!"` / `"…20 invites…"`.
- Filters: `getMyOffers` and `getBriefOffers` take `search.offerStatus` (one status, as the caller sees it: `PENDING` leaves out expired ones, `EXPIRED` includes them). Both sort latest sent first (`sentAt`).

**Invites**

- `inviteCreator` only for your own `OPEN` brief and an `ACTIVE` `CREATOR` → else `BAD_REQUEST` `"Only an active creator can be invited!"`. Inviting again returns the same invite (not an error).
- The creator sees it in `getMyInvites` and as `meInvited: true` on the brief; the owner sees `invited: true` on that creator's offer in `getBriefOffers`.

**Concurrency:** if the owner and the creator act on one offer at the same moment, one wins; the other gets the error for the offer's state now (e.g. `"This offer can no longer be changed this way!"`). Refetch the offer on any `BAD_REQUEST` from these operations.

**UI hints**

- Brief detail, for a creator: "Send offer" (no `meOffer`), the offer with "Edit" / "Withdraw" (`PENDING`), "Send again" (`WITHDRAWN`, `EXPIRED`, or `DECLINED` + `BRIEF_CLOSED` on an open brief), a status badge otherwise; an "Invited" badge from `meInvited`.
- Brief detail, for its owner: the offers list (`getBriefOffers`) with Accept / Decline on `PENDING` ones and an "Invited" badge; "Invite" on creator cards and profiles.
- Everyone: "N offers" from `briefOffers`.
- Dashboard: "My offers" and "Invites" for creators.

### 3.6b 1:1 chat on an offer (D-49)

A private conversation between the brief's owner and the creator of one offer. The owner opens it; then both write. The WebSocket only **tells** clients something changed; every read and write is GraphQL.

**Operations**

| Operation | Who | Notes |
|---|---|---|
| `openConversation(offerId)` | the brief's owner | on a `PENDING` (not expired) or `ACCEPTED` offer; else `BAD_REQUEST` `"A conversation can only be opened on a pending or accepted offer!"`. Opening again returns the same one |
| `getOfferConversation(offerId)` | both members | the offer's conversation, or `null` if the owner hasn't opened one. Use it on the offer card / owner list to show "Open chat" vs "Message" |
| `getMyConversations(input: OrdinaryInquiry!)` | both members | latest message first; never-written ones after them |
| `getConversation(conversationId)` | both members | |
| `getChatUnreadCount` | USER, CREATOR | `Int!`, for the nav badge |
| `getMessages(input: MessagesInquiry!)` | both members | see History |
| `sendMessage(input: SendMessageInput!)` | both members | returns the stored `ChatMessage` |
| `markConversationRead(conversationId)` | both members | the caller's `meUnread` → 0; returns the conversation |

Anyone else (a stranger, an admin) gets `NOT_FOUND` `"No data found!"`: messages are private. Admins only list metadata (`getConversationsByAdmin`, see 3.12) and lock / unlock (`lockConversationByAdmin(conversationId, locked)`).

**`Conversation` fields:** `offerId`, `briefId`, `userId` (owner), `creatorId`, `userData`, `creatorData` (null when deleted, D-38), `briefData { briefTitle briefStatus }`, `offerData { offerStatus offerPrice offerDeliveryDays }` (status as seen now), `lastMessageAt`, `lastMessagePreview` (≤ 140 chars), `lastSenderId`, `meUnread`, `lockedByAdmin`, and:

- `canWrite: Boolean!` — whether a message can be sent now.
- `readOnlyReason` — `null` while writable, else `OFFER_CLOSED` (the offer is declined / withdrawn / expired), `MEMBER_UNAVAILABLE` (a member is blocked or deleted) or `LOCKED_BY_ADMIN`. Show the history, hide the send box, and say why.

**Sending** (`SendMessageInput`)

- `messageText`: 1–3000 characters after trimming; plain text. Else `BAD_REQUEST` `"Message must be text of 1 to 3000 characters!"`.
- `clientMessageId`: a **UUID you generate per message** (`crypto.randomUUID()`). Retrying with the same id (after a timeout or a dropped connection) returns the stored message instead of a duplicate, so retry freely.
- At most 1 message per second per member → `"You can send at most 1 message per second!"`; disable the send button for a second.
- Read-only → `BAD_REQUEST` `"This conversation is read-only!"`: refetch the conversation for the reason.

**History** (`MessagesInquiry`: `conversationId`, `limit` 1–50, optional `before` or `after`, a message `_id`)

- The list is always **oldest first**.
- No cursor: the latest `limit` messages; `hasMore` = older ones exist.
- `before: <oldest shown _id>`: the page before it (scrolling up); `hasMore` = still older ones.
- `after: <newest shown _id>`: newer messages (catching up after the socket reconnects); `hasMore` = still newer ones, ask again.
- Both cursors at once → `BAD_REQUEST`.

**WebSocket events** (the same socket as the community chat, 3.11; connect with the token, reconnect after login / logout)

| `event` | `data` | Meaning |
|---|---|---|
| `chat:message` | `{ conversationId, message: ChatMessage }` | a message in one of your conversations (also your own, to your other tabs) |
| `chat:read` | `{ conversationId }` | you read it in another tab: zero its badge |

Pushes are best-effort: after a reconnect, call `getMessages(after: lastId)` for each open conversation and refetch `getChatUnreadCount`. De-duplicate incoming messages by `_id` (your own send returns the message **and** pushes it).

**UI hints**

- Owner: "Message" on each `PENDING` / `ACCEPTED` offer (opens or reuses the conversation). Creator: "Message" once `getOfferConversation` returns one.
- Dashboard "Messages": `getMyConversations` (preview, time, unread badge); a thread view with history up top and the send box below.
- Render `messageText` as text, never HTML. Mark read when a thread is open and visible.

### 3.6c Notifications (D-50)

A bell with an unread count and a list of what happened to the member: offers, invites, comments and new followers. USER and CREATOR only; an admin gets `FORBIDDEN` (hide the bell).

**Operations**

| Operation | Returns | Notes |
|---|---|---|
| `getMyNotifications(input: NotificationsInquiry!)` | `Notifications { list metaCounter }` | latest first; `page`, `limit` 1–50, optional `unreadOnly` |
| `getNotificationUnreadCount` | `Int!` | for the bell badge |
| `markNotificationRead(notificationId)` | `Notification` | someone else's → `NOT_FOUND`; already read changes nothing |
| `markAllNotificationsRead` | `Int!` | how many changed |

**`Notification` fields:** `notificationType`, `notificationStatus` (`WAIT` = unread, `READ`), `notificationGroup`, `notificationTitle`, `notificationDesc`, `authorId`, `authorData` (null when deleted, D-38), `receiverId`, `productId` / `briefId` / `articleId`, `createdAt`.

**Word it on the client** from `notificationType` (translate it), with the author's name and `notificationTitle` (plain text):

| `notificationType` | Sentence | Link |
|---|---|---|
| `OFFER_RECEIVED` | {author} sent an offer on "{title}" | the brief |
| `OFFER_WITHDRAWN` | {author} withdrew their offer on "{title}" | the brief |
| `OFFER_ACCEPTED` / `OFFER_DECLINED` | {author} accepted / declined your offer on "{title}" | the brief |
| `INVITE` | {author} invited you to send an offer on "{title}" | the brief |
| `COMMENT` | {author} commented on "{title}" (+ `notificationDesc`) | by `notificationGroup`: the agent, brief, article, or your profile |
| `FOLLOW` | {author} started following you | the author's profile |

Unknown types (added later): show a generic line and no link.

**WebSocket events** (same socket as 3.6b)

| `event` | `data` | Meaning |
|---|---|---|
| `notification:new` | `{ notificationId }` | refetch the count (and the list, if open) |
| `notification:read` | `{}` | you read some in another tab: refetch the count |

Pushes are best-effort: refetch the count after a reconnect.

### 3.7 My briefs (USER only)

**Operations** (all USER only; CREATOR and ADMIN get `FORBIDDEN` `"Allowed only for members with specific roles!"`)

- `getMyBriefs(input: MyBriefsInquiry!)`: the caller's `OPEN` and `CLOSED` briefs. `search` (`MBISearch`): `categoryList`, `text`, `briefStatus` (`OPEN` or `CLOSED`; `DELETE` → `BAD_REQUEST`). Same sorts as 3.6.
- `createBrief(input: BriefInput!)`
- `updateBrief(input: BriefUpdate!)`: owner only.

**Create / edit form**

| Field | Create | Rule |
|---|---|---|
| `briefTitle` | required | 3–100 characters |
| `briefContent` | required | 20–3000 characters |
| `briefCategory` | required | `AgentCategory` |
| `briefBudget` | optional | if sent, > 0 (D-04) → else `BAD_REQUEST` `"Budget must be greater than 0!"`. Leave empty for "open to offers" |
| `briefDeadline` | optional | if sent, in the future (D-05) → else `BAD_REQUEST` `"Deadline must be in the future!"` |

On update: leave a field out to keep it; `null` clears `briefBudget` / `briefDeadline`; `null` on category, status, title or content → `BAD_REQUEST`. A **closed** brief's fields can be edited.

**Status: close, reopen, delete (D-30)**

| From | To | Allowed |
|---|---|---|
| `OPEN` | `CLOSED` | yes (close); sets `closedAt` |
| `CLOSED` | `OPEN` | yes (reopen); clears `closedAt`; deadline rule below |
| `OPEN` / `CLOSED` | `DELETE` | yes (final) |
| same as current | same | yes, no change |
| anything else | — | `BAD_REQUEST` `"Brief status can only change between OPEN and CLOSED, or to DELETE!"` |

**Deadline rule on update (D-31)**

- A `briefDeadline` you **send** must be in the future (server time, no grace period).
- An ordinary edit, close or delete **doesn't** check the stored deadline. A brief whose deadline has passed can still be edited, closed and deleted.
- **Reopening** (`CLOSED → OPEN`) needs the final deadline empty or in the future. If the stored deadline has passed, send a new deadline **or `null` in the same call** as the status change:

  ```graphql
  mutation {
    updateBrief(input: { _id: "…", briefStatus: OPEN, briefDeadline: "2026-12-31T00:00:00.000Z" }) { _id briefStatus briefDeadline }
  }
  ```

  Otherwise → `BAD_REQUEST` `"Deadline must be in the future!"`.

**Errors**

| Code | Message | When / UI |
|---|---|---|
| `BAD_REQUEST` | `Budget must be greater than 0!` | under budget |
| `BAD_REQUEST` | `Deadline must be in the future!` | under deadline; on reopen, open the deadline dialog |
| `BAD_REQUEST` | status change message above | shouldn't happen if buttons follow the table |
| `NOT_FOUND` | `Update failed!` | brief deleted, not yours, missing, or changed meanwhile. Reload |
| `FORBIDDEN` | `Allowed only for members with specific roles!` | a creator or admin; hide the page for them |

**UI hints**

- Per brief: **Close** (when `OPEN`), **Reopen** (when `CLOSED`), **Delete** (always, with a "can't be undone" confirm), **Edit**.
- **Reopen:** if `briefDeadline` is in the past, open a dialog first: "The deadline has passed. Choose a new deadline or remove it." Then send `briefStatus: OPEN` + `briefDeadline` (new date or `null`) together.
- Deadline picker: disallow past dates.
- `memberBriefs` changes only on create and delete, not on close / reopen.

### 3.8 Comments

**Operations:** `getComments(input: CommentsInquiry!)` (public), `createComment`, `updateComment` (logged in), `removeCommentByAdmin` (3.12).

**Changes**

- `getComments` **requires** `search.commentGroup` next to `commentRefId`: `{ commentRefId, commentGroup: PRODUCT }`. Without it → `GRAPHQL_VALIDATION_FAILED` (D-16). Only comments of that group are returned.
- `CommentGroup.PROPERTY` → `PRODUCT`; new `BRIEF`. Sending `PROPERTY` → `GRAPHQL_VALIDATION_FAILED`.
- `commentContent` is 1–1000 characters (since Step 13a, D-35; was 1–100).
- Sorts: `createdAt`, `updatedAt`.
- **Deleted author (D-38, Step 13a):** the comment of a member who was deleted stays in the list, with `memberData: null` (`memberId` is still set). Show "Deleted member" without a profile link: `getMember` answers `NOT_FOUND` for them. A blocked author is shown as usual (their profile still opens). The same holds for every joined member: `memberData` on products, briefs, articles, favorites, visited and admin lists, and `followerData` / `followingData` in follow lists. Since D-40 only USER and CREATOR members can follow (`subscribe` as an admin → `FORBIDDEN`), and an admin can't be followed (`NOT_FOUND`): hide the Follow button from admins. Since D-39 a deleted member's follows are removed and the other side's counts drop, so they don't appear in follow lists at all; skip a null `followerData` / `followingData` if one ever comes.

**Who can read (comments follow their target's visibility)**

| Group | Readable when | Otherwise |
|---|---|---|
| `PRODUCT` | product is `ACTIVE`; a `PAUSED` product only for owner / admin | `NOT_FOUND` `"No data found!"` (also for missing or deleted products; before, an empty list) |
| `BRIEF` | brief is `OPEN` or `CLOSED`, for everyone, guests included | `NOT_FOUND` for deleted or missing |
| `ARTICLE` | article exists and isn't deleted | `NOT_FOUND` |
| `MEMBER` | member exists and isn't deleted (blocked members' comments stay readable) | `NOT_FOUND` |

**Who can write** (`createComment`)

- Any logged-in member, on an `ACTIVE` product, an `OPEN` brief (the brief's owner too), an `ACTIVE` article or an active member.
- A `PAUSED` product, `CLOSED` brief, or a missing / deleted target → `NOT_FOUND` `"No data found!"`. A malformed `commentRefId` → `BAD_REQUEST`.

**Deleting** (`updateComment({ _id, commentStatus: DELETE })`, own comments)

- The target's counter (`productComments`, `briefComments`, …) now drops by 1 (B19). Update it locally or refetch.
- A second delete, someone else's comment, or a missing comment → `NOT_FOUND` `"Update failed!"`.

**UI hints**

- **Closed brief:** show the comments, hide the comment box, and show "This brief is closed" instead.
- **Paused product (owner view):** hide the comment box.
- Show the comment box only to logged-in members; for guests show "Log in to comment".
- Treat `NOT_FOUND` from `getComments` as "target not available", not as "no comments".

### 3.9 Likes, views, follows, favorites

**Likes**

- `likeTargetProperty(propertyId)` → `likeTargetProduct(productId)`. It toggles: call again to unlike. Use the returned `meLiked` / `productLikes`: since Step 13a (D-37) all three like mutations return `meLiked` for the caller (one entry after a like, `[]` after an unlike), so no cache write is needed.
- `likeTargetProduct` on a paused, deleted or missing product → `NOT_FOUND`. Products only; briefs have no likes.
- `likeTargetMember`, `likeTargetBoardArticle`: unchanged names; a missing target → `NOT_FOUND` (was `INTERNAL_SERVER_ERROR`).

**Favorites and recently viewed**

- `getFavorities(input: { page, limit })` and `getVisited(input: { page, limit })` keep their names (including the misspelling) and now return `Products`. Update fragments from `property*` to `product*`.
- They return only `ACTIVE` products (D-16). A liked product that is later paused or deleted disappears from favorites; `metaCounter` matches.

**Views**

- No client call; `getProduct` / `getBrief` / `getMember` / `getBoardArticle` record the view.
- Views are counted for logged-in members only, once per member, never for the owner, never for admins (D-42), never on paused products or closed briefs. Don't expect the view counter to change when you open your own item.
- A repeat view refreshes the view's time (B24): `getVisited` lists the latest visit first.

**Filter counts for /agents (D-43)**

- `getProductFacets(input: { categoryList, pricingList, pricesRange, tagList, text })` → `{ categories { value count } pricing { value count } }`. Public. The input is the same object as `getProducts(input: { search })`.
- All 8 categories and 4 pricings come back, in enum order, `0` when nothing matches. Disable options with `0` (unless selected).
- Each group ignores its own filter: category counts use every filter except `categoryList`, pricing counts every filter except `pricingList`. "All" = the sum of the category counts.
- With `pricesRange`, `FREE` and `CUSTOM` count `0` (D-03). `start > end` → `BAD_REQUEST` `INVALID_PRICE_RANGE`, as in `getProducts`.
- Send it as its own query next to `getProducts`: it does not depend on `page` or `sort`, so Apollo reuses it when only those change.

**Filters, counts and the live badge for /briefs (D-44)**

- `getBriefFacets(input: BISearch)` → `{ categories { value count } budgetTypes { value count } statuses { value count } }`. Public. Same input object as `getBriefs(input: { search })`.
- Every value comes back in enum order, `0` when nothing matches; `statuses` has `OPEN` and `CLOSED` only. Each group ignores its own filter (categories without `categoryList`, budget types without `budgetTypeList`, statuses without `briefStatus`). `hidePastDeadline` changes the `OPEN` counts only.
- `getOpenBriefStats` → `{ openNow budgetTotal }`. Public, no input, ignores the visitor's filters: `OPEN` briefs whose deadline has not passed, and the sum of their fixed budgets in USD (UZS at the bank rate, D-65; rounded to cents). Hide the badge when `openNow` is `0`, and the budget part when `budgetTotal` is `0`.
- A brief stays `OPEN` after its deadline (nothing closes it yet). Send `hidePastDeadline: true` with the Open tab by default, and show the "past deadline" state from `briefDeadline` when it is off.
- Send `getBriefs`, `getBriefFacets` and `getOpenBriefStats` as separate queries: the counts don't depend on `page` or `sort`, and the badge doesn't depend on any filter.

**Saved briefs (D-47)**

- `saveBrief(briefId)` and `unsaveBrief(briefId)`: `USER` and `CREATOR` only (an admin → `FORBIDDEN`). Both return the brief with `meSaved`; select `_id meSaved` and Apollo updates every list and the detail page that show it. Not a toggle: saving a saved brief or unsaving an unsaved one changes nothing and is not an error, so a double click is harmless.
- `saveBrief` on a deleted or missing brief → `NOT_FOUND` `"No data found!"`; on your own brief → `BAD_REQUEST` `"Not Allowed Request!"` (hide the button for the owner). `CLOSED` briefs can be saved.
- `unsaveBrief` removes the save even when the brief is gone, then answers `NOT_FOUND` for a deleted brief: drop it from the list either way.
- `getSavedBriefs(input: { page, limit })` → `Briefs`: the caller's saved briefs, latest saved first, `meSaved: true`. Only `OPEN` and `CLOSED` briefs: a deleted brief disappears and `metaCounter` matches. Show the "Closed" badge on closed ones. It changes when the member saves elsewhere: ask the server when the page opens (`cache-and-network`).
- Guests: the button asks them to log in first; there is nothing to send.
- Saves are private: no counter anywhere, and the brief's owner never learns who saved it.

**Filters, counts and the hero line for /creators (D-45)**

- `getCreatorFacets(input: CRISearch)` → `{ categories { value count } all withoutAgents following }`. Public (`following` needs the token). Same input object as `getCreators(input: { search })`.
- `categories`: all 8, in enum order; a creator counts once in each category they build in. Each count ignores `categoryList` itself.
- `all`: the "All" option — creators matching every filter but `categoryList`. Not the sum of `categories`: a creator who builds in two categories counts in both.
- `withoutAgents`: how many creators `withAgentsOnly: true` hides ("3 creators have no agents yet. Show them"); `0` when it is off.
- `following`: how many matching creators the caller follows (the "Following" chip); `0` for guests.
- `getCreatorStats` → `{ creators agents faces { ...Member memberCategories } }`. Public, no input: ACTIVE creators, their ACTIVE agents, and the 5 best-ranked creators with an agent.

**Who viewed your profile (D-42)**

- `getProfileVisitors(input: { page, limit })` → `{ list { _id visitor { ...Member } visitedAt } metaCounter { total } privateCount }`. USER and CREATOR only (`FORBIDDEN` for admins, `UNAUTHENTICATED` for guests).
- Visits of the caller's profile in the last 90 days, latest first. Deleted members and admins never appear. `visitedAt` is the latest visit.
- `privateCount`: visitors who browse privately. Show them as a number ("3 more members browsed privately"), never as rows.
- `Member.memberBrowsePrivately`: `true` / `false` for the member themself (`getMe`, `updateMember`), `null` for everyone else. Set it with `updateMember(input: { memberBrowsePrivately: true })`; `null` → `BAD_REQUEST`.

**Follows**

- `subscribe(input: memberId)`, `unsubscribe(input: memberId)`: logged in.
  - Following yourself → `BAD_REQUEST` `"Self subscription is denied!"`. Hide the button on your own profile.
  - `unsubscribe` when not following → `NOT_FOUND`.
- `getMemberFollowings(input: { page, limit, search: { followerId } })`: who `followerId` follows.
- `getMemberFollowers(input: { page, limit, search: { followingId } })`: who follows `followingId`.
  - Missing id → `BAD_REQUEST`; malformed id → `BAD_REQUEST` (B16).
- Results carry `meFollowed` for logged-in viewers.

### 3.10 Community board (articles)

Unchanged operations: `createBoardArticle`, `getBoardArticle(articleId)`, `getBoardArticles`, `updateBoardArticle`, `likeTargetBoardArticle(articleId)`.

**Changes**

- `articleTitle` 3–50, `articleContent` 3–3000 characters (since Step 13a, D-35; was 3–250). `articleImage` optional; upload with `target: "article"`.
- Update: `null` on `articleTitle`, `articleContent`, `articleStatus` → `BAD_REQUEST`; `null` on `articleImage` clears it (B11).
- `getBoardArticles`: `search.text` max 100; a malformed `search.memberId` → `BAD_REQUEST` (B16).
- Since D-46, `search.text` matches the title, the content, or the author's nick / full name; blank text is no filter. Ties in every sort go to the newest article, so pages never repeat one.
- `sort: "articleComments"` = "Most discussed" (D-46).

**Topic counts, the hero and "Active writers" for /community (D-46)**

- `getArticleFacets(input: BAISearch)` → `{ categories { value count } all }`. Public. Same search object as `getBoardArticles(input: { search })`. All 4 topics in enum order, `0` when nothing matches; the counts ignore `articleCategory` itself. `all` is the "All" tab.
- `getCommunityStats` → `{ articles writers topWriters { memberData { ...Member } articles likes } }`. Public, no input. `articles`: every listed article; `writers`: ACTIVE members with an article; `topWriters`: the 5 most liked writers (then most articles). Hide the sidebar when `topWriters` is empty.
- The hero's latest article: `getBoardArticles(input: { page: 1, limit: 1, search: {} })`.
- Send the list, the counts and the stats as separate queries: the counts don't depend on `page` or `sort`, the stats on nothing.
- The chat's online number is the socket's `totalClients`: it counts every open connection, guests included. Say "N online", not "N members"; there is no list of who is online.
- `getBoardArticle` on a missing or deleted article → `NOT_FOUND` `"No data found!"`.
- `updateBoardArticle` on a missing, someone else's, or deleted article → `NOT_FOUND` `"Update failed!"`.
- Article content is plain text: render it as text, not HTML.

### 3.11 Community chat (WebSocket)

D-19 keeps the public chat for the MVP. It is a raw WebSocket (`ws`), not Socket.IO.

**Protocol**

- Connect to `ws://<api-host>:<PORT_API>?token=<accessToken>` (the token as a query parameter; leave it out for guests). A missing, invalid or expired token, or a member who isn't `ACTIVE`, connects as a **guest**.
- Send a message: `{"event":"message","data":"<text>"}`.
- The server sends JSON frames with an `event` field:

  | `event` | Payload | Meaning |
  |---|---|---|
  | `getMessages` | `{ list: [{ event, text, memberData }] }` | the last 5 messages, sent once on connect |
  | `message` | `{ text, memberData }` | a new message, to everyone including the sender |
  | `info` | `{ totalClients, memberData, action: "joined" \| "left" }` | someone joined or left; `memberData` is `null` for guests |
  | `error` | `{ message }` | only to the sender, see below |

- `memberData` has only `_id`, `memberNick`, `memberImage`, `memberType`. Don't expect other member fields.

**Errors** (the `error` event)

| Message | When |
|---|---|
| `You are not authenticated, please login first!` | a guest tried to send |
| `Message must be text of 1 to 3000 characters!` | empty (after trimming) or longer than 3000 (Step 13a, D-35) |
| `You can send at most 1 message per second!` | rate limit, per member across all their tabs |

A member blocked or deleted while connected gets `You are not authenticated, please login first!` on their next message and is a guest from then on (Step 13a).

**UI hints**

- **Render message text as plain text** (text nodes / the framework's default escaping). Never `innerHTML` or `dangerouslySetInnerHTML`.
- Guests can read; **hide the send box** for them ("Log in to chat").
- Show the `error` messages to the sender (e.g. under the input); disable the send button for 1 second after sending.
- Limit the input to 3000 characters.
- Reconnect after login / logout so the socket uses the new token.
- Private messages are not in this socket chat: they are the 1:1 conversations on offers (3.6b, D-49), which push over the same socket.

### 3.11b AI assistant (D-54)

One mutation, for guests and members (send the token when there is one):

```graphql
mutation ($input: AssistantInput!) {
  askAssistant(input: $input) {
    status          # ANSWERED | SEARCH_ONLY | LIMIT_REACHED
    answer          # the model's text, plain; "" for SEARCH_ONLY and LIMIT_REACHED
    outOfScope      # the question was not about AgentsHub
    needsDetails    # the need was too vague: answer is one question back, no picks (D-60)
    contactSupport  # only a person can help: show the support contact under the answer (D-60)
    picks { reason product { _id productTitle productPricing productPrice memberData { memberNick } meLiked { myFavorite } } }
    brief { title content }   # a draft for the brief form when no agent fits; null otherwise
    loginRequired   # LIMIT_REACHED for a guest
    remainingToday
  }
}
```

- `input.question`: 1–500 characters (blank after trimming → `BAD_REQUEST`). `input.history` (optional, D-71): the open conversation's last answered turns, oldest first, at most 6, each `{ question, answer }` (question up to 500, answer up to 600 characters: the answer's text, plus the agents it showed by title); none after the conversation is cleared, and no turn that failed or hit the limit. More turns or longer texts → `BAD_REQUEST`. `input.previousQuestion` (optional, up to 500) is the older form of the same (one question, no answer): read only when `history` is absent. `input.locale`: `EN` / `UZ` / `KO`, the site's current language; the answer's language is one the visitor asked for, else the question's, else the conversation's, and the site language only when none of those is clear.
- Limits per day (UTC): a guest 15 per IP address, a member 100. Repeated questions (same text and language, within 10 minutes) come from a cache and do not count.
- **ANSWERED:** show `answer`, then the picks as agent cards with `reason` under each. With `brief`, show a "Post a brief" button that opens the brief form filled with `brief.title` / `brief.content` (only for a member who can post briefs; a guest logs in first).
- **SEARCH_ONLY:** the model was not used (no key, an outage, the site's daily cap). `answer` is empty: show your own localized line ("Here are the closest matches") above the picks; reasons are empty.
- **LIMIT_REACHED:** no picks. `loginRequired: true` → "You've used today's free questions. Log in to continue" with a login button; otherwise "You've used today's questions; come back tomorrow".
- `outOfScope: true`: show `answer` only (it invites the visitor to describe a business problem).
- `needsDetails: true`: show `answer` only; it is a question for the visitor to answer in the next message.
- `contactSupport: true` (any status, with or without picks): under the answer, show the support contact as a `mailto:` link. The site renders the address; the model never writes one (D-60).
- The answer depends on who asks (a guest, a "Find or order an agent" member or a "Sell agents I build" member), taken from the token, so send the token whenever there is one.
- Render every text as plain text. Links, emails and phone numbers are already removed on the server.

### 3.11c Voice questions (D-56)

Show the microphone only when the API says voice is on (no speech key → `false`):

```graphql
query { assistantVoiceEnabled }
```

Record with `MediaRecorder` (Chrome writes `audio/webm`, Safari `audio/mp4`, Firefox `audio/ogg`), stop at 30 seconds, and send the file through the upload link (the same multipart request as `imageUploader`, with the `apollo-require-preflight` header). There is no Send step: the question is asked as soon as the recording stops.

```graphql
mutation ($audio: Upload!, $input: AssistantVoiceInput!) {
  askAssistantByVoice(audio: $audio, input: $input) {
    status               # HEARD | EMPTY | LIMIT_REACHED | UNAVAILABLE
    transcript           # what was heard; show it as the visitor's message ("" unless HEARD)
    answer { ...the same fields as askAssistant }   # null unless HEARD
    loginRequired        # LIMIT_REACHED for a guest
    remainingVoiceToday
    speechUrl            # the answer read aloud; null when spoken answers are off or used up today
  }
}
```

- `input`: `history` (or the older `previousQuestion`) and `locale` as in `askAssistant` (the locale is also the language hint: Uzbek and Korean sites; English lets the model detect).
- **HEARD:** show `transcript` as the visitor's bubble, then `answer` exactly as an `askAssistant` answer (it can itself be `LIMIT_REACHED` or `SEARCH_ONLY`). Use `transcript` as the next `previousQuestion`.
- **EMPTY:** "I didn't catch that, try again".
- **LIMIT_REACHED:** `loginRequired: true` → log in for more voice questions; otherwise "Voice questions are used up for today, you can still type". Typing keeps working.
- **UNAVAILABLE:** "Voice isn't available right now, please type your question".
- Errors: a file that is not audio → `BAD_REQUEST` `"Please provide a webm, mp4, ogg, mp3 or wav recording!"`; over 1 MB → `BAD_REQUEST` `"A recording must be at most 1 MB (about 30 seconds)!"`.
- Limits per day: a guest 5 recordings, a member 30 (each also uses one question).
- **Spoken answers:** when `speechUrl` is not null, play `API_ORIGIN + speechUrl` in an `<audio>` element at once (it is an MP3 that starts playing while it downloads; the link works for 10 minutes). Show the text answer and cards immediately, do not wait for the audio. `speechUrl` comes with HEARD (the answer) and with EMPTY ("didn't catch that"). A link that fails (404 expired, 429 used up, 503) just means no sound: keep the text.
- **Like a phone call:** when the audio ends, open the microphone again; stop a recording on silence or after 30 seconds. Let the visitor end the call at any time; stop playback as soon as they start talking.

### 3.11d "Write with AI" on the forms (D-58)

Show the button on the brief form (USER) and the agent form (CREATOR) only when:

```graphql
query { aiWritingEnabled }
```

```graphql
mutation ($input: AiBriefDraftInput!) {      # USER only
  draftBriefWithAi(input: $input) { status remainingToday draft { briefTitle briefCategory briefContent } }
}
mutation ($input: AiAgentDraftInput!) {      # CREATOR only
  draftAgentWithAi(input: $input) { status remainingToday draft { productTitle productCategory productDesc productTags } }
}
```

- Input: `notes` (10–1,500 characters, the member's own words), optionally what the form holds (`currentTitle`, `currentContent` / `currentDesc`, `currentTags`) to improve it, and `locale`.
- `DRAFTED`: show the draft for review; "Use this draft" fills the fields (never submits). `UNCLEAR`: ask for more detail about the need or the agent. `LIMIT_REACHED`: 20 drafts a day are used up. `UNAVAILABLE`: write the form by hand.
- Errors: notes too short or long → `BAD_REQUEST`; the wrong member type → `FORBIDDEN`; a guest → `UNAUTHENTICATED`.

### 3.12 Admin pages

All `*ByAdmin` operations need an `ADMIN` token; others get `FORBIDDEN` `"Allowed only for members with specific roles!"`.

**Members**

- `getAllMembersByAdmin(input: MembersInquiry!)`: `search` (`MISearch`): `memberStatus`, `memberType`, `text` (max 100). Sorts in 2.5.
- `updateMemberByAdmin(input: MemberUpdateByAdmin!)`:
  - can change `memberStatus` (`ACTIVE`, `BLOCK`, `DELETE`) and profile fields;
  - **can't** change `memberType` or the password: both fields are gone (D-14, D-24). Sending them → `GRAPHQL_VALIDATION_FAILED`;
  - phone is E.164 (D-25); a duplicate nick / phone → `CONFLICT`; a missing member → `NOT_FOUND`.
- Blocking a member takes effect on their **next** request: they get `FORBIDDEN` "You have been blocked!" and are logged out (B17).
- Admins see members' contacts (they're logged in).

**Products**

- `getAllProductsByAdmin(input: AllProductsInquiry!)`: every status, including `PAUSED` and `DELETE`. `search` (`ALPISearch`): `productStatus`, `memberId`, `periodsRange`, `productFlagStatus` (D-55), plus the 3.3 filters.
- **Flag review (D-55):** a product whose title, description or tags read like instructions to an AI is saved with `productFlagStatus: FLAGGED` and `productFlagReasons` (rule ids such as `ignore_instructions`, `recommend_only`). It stays in the catalog and in search, but the AI assistant never recommends it. Admin queue: `getAllProductsByAdmin` with `search: { productFlagStatus: FLAGGED }`; show the reasons and the text. Harmless → `clearProductFlagByAdmin(productId)` (→ `CLEARED`; only a FLAGGED product, otherwise `UPDATE_FAILED`). Harmful → pause or delete it with `updateProductByAdmin`. A creator who edits the text gets a new check (a CLEARED product can be flagged again).
- `updateProductByAdmin(input: ProductUpdate!)`: same field rules, price rule and status table as the owner (D-29): pause, resume, delete. A deleted or missing product → `NOT_FOUND` `"Update failed!"`.
- `getProduct` returns paused products to admins (with no view counted), but not deleted ones; use the admin list for those.

**Briefs**

- `getAllBriefsByAdmin(input: AllBriefsInquiry!)`: every status. `search` (`ALBISearch`): `briefStatus`, `memberId`, `categoryList`, `text`.
- `updateBriefByAdmin(input: BriefUpdate!)`: any member's brief, same rules and errors as `updateBrief` (3.7), including the reopen deadline rule.

**Board articles and comments**

- `getAllBoardArticlesByAdmin`: `search` (`ABAISearch`): `articleStatus`, `articleCategory`.
- `updateBoardArticleByAdmin`: same rules as the owner update.
- `removeCommentByAdmin(commentId)`: hard delete; the target's comment counter drops by 1 if the comment was still active (B19).

**Conversations (D-49)**

- `getConversationsByAdmin(input: ConversationsAdminInquiry!)`: `page`, `limit` 1–100, optional `lockedByAdmin` (`true` → locked only, `false` → the others). Latest message first. The members, brief, offer, `lastMessageAt`, `lockedByAdmin` and `readOnlyReason` are there; **`lastMessagePreview` is always `null` for an admin** (messages are private), and `meUnread` too.
- `lockConversationByAdmin(conversationId, locked)`: a locked conversation takes no messages (`readOnlyReason` `LOCKED_BY_ADMIN`); unlocking gives back whatever the offer and members allow. A missing one → `NOT_FOUND`. The members find out on their next read or send (no push).

**Two-step remove (D-28)**

`removeProductByAdmin`, `removeBriefByAdmin` and `removeBoardArticleByAdmin` **hard-delete only items already set to `DELETE`**:

1. Soft delete: `updateProductByAdmin` / `updateBriefByAdmin` / `updateBoardArticleByAdmin` with status `DELETE`.
2. Remove: `removeProductByAdmin(productId)` / `removeBriefByAdmin(briefId)` / `removeBoardArticleByAdmin(articleId)`.

Calling remove on an active / open / closed / paused or missing item → `NOT_FOUND` `"Remove failed!"`. In Nestar, `removeBoardArticleByAdmin` removed `ACTIVE` articles in one call; that no longer works.

**UI hints**

- In admin tables, show a **Delete** action for live items and a **Remove permanently** action only for items whose status is `DELETE`, with a confirm dialog ("cannot be undone").
- Status dropdowns should offer only the allowed transitions (3.5, 3.7).

---

## 4. Checklist

### Global

- [ ] API client sends `Authorization: Bearer <token>`; the profile is loaded from `login` / `getMe`, never decoded from the token (S9, D-33).
- [ ] Error handler: `UNAUTHENTICATED`, or `extensions.reason === "MEMBER_BLOCKED"` → clear token and redirect to login (not on the login form). Other `FORBIDDEN` → message only (B17, D-33).
- [ ] On app start with a stored token, call `getMe` to restore the session (D-33).
- [ ] Field errors from `extensions.validationErrors`; business errors from `message`; message strings kept as constants (B14, B15).
- [ ] Malformed id from a URL → "not found" page (B18).
- [ ] Update forms send only changed fields; cleared optional fields as `null`; `memberImage` cleared with `''` (B11, D-15).
- [ ] List queries use the new sort values; total read as `metaCounter?.[0]?.total ?? 0`.
- [ ] Prices shown in their own currency (USD or soʻm), subscriptions as "/ month" (D-65).
- [ ] Placeholder image when `memberImage` is `''` (D-15).
- [ ] Client types regenerated from introspection; no `Property`, `property*`, `AGENT`, `getAgents`, `memberProperties` left (`grep -ri "propert\|agent"` in the frontend).

### Removed real-estate features (D-10)

- [ ] Property pages, routes and components removed or converted to products.
- [ ] Filters for location, type, rooms, beds, square, options, barter / rent removed.
- [ ] "Sold" state, `soldAt`, `constructedAt`, address and map UI removed.
- [ ] `memberAddress` removed from profile views and forms.

### Signup, login, profile

- [ ] Signup requires choosing `USER` or `CREATOR` (D-14).
- [ ] Login shows one error for wrong nick / password; a blocked screen for `FORBIDDEN` (D-27).
- [ ] Password rules: 8+ characters, ≤ 72 bytes on signup and new password; no length check on login (D-26).
- [ ] The phone input produces E.164 (D-25); the Telegram input sends a bare username (D-59).
- [ ] Contacts shown only to logged-in viewers, from the API's `null`; "Log in to see contacts" for guests; own contacts loaded with `getMe` after login (D-07, D-23, D-33).
- [ ] Separate "Change password" form using `changePassword`; `memberPassword` removed from profile edit; no "Forgot password" (D-24).
- [ ] `memberProducts` / `memberBriefs` shown on profiles.

### Products

- [ ] Marketplace filters: category, pricing, price range, tags, text; `INVALID_PRICE_RANGE` handled.
- [ ] `productPrice` nullable: "Free" / "Custom quote" / `$X` / `$X / month` (D-03).
- [ ] Detail page handles `NOT_FOUND` for paused, deleted and old links (D-16).
- [ ] Owner's paused product: banner; like and comment controls hidden (D-16).
- [ ] Creator dashboard uses `getCreatorProducts`, with a "Paused" badge and status tabs.
- [ ] Create / edit form: category, pricing, conditional price, desc 20–3000, ≥ 1 image, demo URL, tags; price input shown only for `ONE_TIME` / `SUBSCRIPTION`; `CONFLICT` on duplicate title.
- [ ] Pause / resume / delete buttons following the status table (D-16, D-29).
- [ ] Image upload uses `target: "product"`.

### Briefs

- [ ] Brief list (open by default, "show closed" option) and detail pages, public.
- [ ] "Open to offers" for `null` budget, "No deadline" for `null` deadline, "Deadline passed" for past deadlines (D-04, D-05).
- [ ] "Closed" badge (D-30).
- [ ] "Post a brief" / "My briefs" only for `USER` members.
- [ ] Create / edit form: budget > 0 or empty, future-only deadline picker.
- [ ] Close / reopen / delete buttons; reopen asks for a new deadline (or none) when the deadline has passed, and sends it with the status change (D-31).
- [ ] Save button on the list and the detail page for `USER` / `CREATOR` (not on your own brief), login prompt for guests, none for admins; "Saved briefs" in the dashboard (D-47).
- [ ] Chat (D-49): owner opens on an offer, both write; `clientMessageId` UUIDs and retries; read-only states from `readOnlyReason`; cursor history; socket `chat:message` / `chat:read`, catch-up after reconnect; unread badge.
- [ ] Offers (D-48): send / edit / withdraw / send again from `meOffer`; the owner's list with accept / decline; "N offers" from `briefOffers`; live expiry from `expiresAt`; invites; "My offers" and "Invites" in the creator dashboard.

### Comments, likes, follows

- [ ] `getComments` sends `commentGroup`; `PROPERTY` → `PRODUCT`; `BRIEF` supported.
- [ ] `NOT_FOUND` from `getComments` → "not available", not "no comments".
- [ ] No comment box on closed briefs (comments still shown) or on paused products (D-30, D-16).
- [ ] Counters updated after deleting a comment (B19).
- [ ] `likeTargetProduct`; favorites and visited use the `Product` fragment.
- [ ] Follow button hidden on your own profile.

### Board and chat

- [ ] Article title / content limits; article content rendered as text.
- [ ] Chat: plain-text rendering, send box hidden for guests, server errors shown, 500-character limit, public member fields only, reconnect on login / logout (D-19).

### Notifications (D-50)

- [ ] Bell with `getNotificationUnreadCount` for USER / CREATOR only; refetch on `notification:new` / `notification:read` and after reconnect.
- [ ] Sentences from `notificationType` in every language; title and description as text; a deleted author shown as such.
- [ ] Opening one marks it read; "Mark all as read".

### Admin

- [ ] No member type or password editing (D-14, D-24).
- [ ] Product pause / resume / delete for admins (D-29).
- [ ] Brief admin list and edit, including the reopen deadline rule.
- [ ] Two-step remove for products, briefs and articles: soft delete first, then "Remove permanently" (D-28).

---

### Client crash reports (D-72)

- `POST {API}/client-errors`, JSON `{ source: 'boundary' | 'window' | 'rejection', name, message, stack, path, translated, reloaded, buildId }`. Public, no token; always `204`. The API keeps known fields only, cuts each to a limit, logs it under `CLIENT_ERROR` and bounds the volume per address and per hour.

## Appendix: error messages

The `message` strings the UI may need to match. Codes are those the API returns for each.

| Message | Code | Where |
|---|---|---|
| `No data found!` | `NOT_FOUND` (or `BAD_REQUEST` for a `DELETE` status filter) | detail pages, comments, likes, list status filters |
| `Update failed!` | `NOT_FOUND` | `update*` on missing, hidden, not-yours or concurrently changed items |
| `Remove failed!` | `NOT_FOUND` | `remove*ByAdmin` on items not in `DELETE` |
| `Create failed!` | `BAD_REQUEST` | other create failures |
| `<arg> must be a mongodb id` | `BAD_REQUEST` | malformed id (B18) |
| `Already used member nick or phone` | `CONFLICT` | signup, member updates |
| `A product with this title already exists for this creator!` | `CONFLICT` | product create / update |
| `Wrong member nick or password!` | `UNAUTHENTICATED` | login |
| `Too many failed logins. Try again in a few minutes!` | `TOO_MANY_REQUESTS` | login, after 10 failures from one address for one nick in 15 minutes (D-51) |
| `You have been blocked!` | `FORBIDDEN`, `reason: MEMBER_BLOCKED` | login, `getMe`, any logged-in operation |
| `You are not authenticated, please login first!` | `UNAUTHENTICATED` | bad / expired token, deleted member; chat send as guest |
| `Bearer Token is not provided!` | `UNAUTHENTICATED` | logged-in operation without a token |
| `Allowed only for members with specific roles!` | `FORBIDDEN` | wrong role |
| `Wrong password, try again!` | `BAD_REQUEST` | `changePassword` |
| `New password must be different from the current password!` | `BAD_REQUEST` | `changePassword` |
| `Password must be at least 8 characters!` | `BAD_REQUEST` | signup, `changePassword` |
| `Password must be at most 72 bytes (72 Latin letters, fewer for other alphabets and emoji)!` | `BAD_REQUEST` | signup, `changePassword` |
| `Phone number must be in international format, e.g. +998901234567 (8 to 15 digits)!` | `BAD_REQUEST` | signup, member updates |
| `Telegram username must be 5 to 32 Latin letters, digits or underscores, starting with a letter, without @!` | `BAD_REQUEST` | member updates |
| `Please provide a valid email of at most 254 characters!` | `BAD_REQUEST` | member updates |
| `Price greater than 0 is required for ONE_TIME and SUBSCRIPTION pricing!` | `BAD_REQUEST` | product create / update |
| `Price is not allowed for FREE and CUSTOM pricing!` | `BAD_REQUEST` | product create / update |
| `Price range start must not be greater than its end!` | `BAD_REQUEST` | product lists |
| `Product status can only change between ACTIVE and PAUSED, or to DELETE!` | `BAD_REQUEST` | product update |
| `Budget must be greater than 0!` | `BAD_REQUEST` | brief create / update |
| `Deadline must be in the future!` | `BAD_REQUEST` | brief create / update / reopen |
| `Brief status can only change between OPEN and CLOSED, or to DELETE!` | `BAD_REQUEST` | brief update |
| `This brief is not open for offers!` | `BAD_REQUEST` | `createOffer`, `acceptOffer`, `inviteCreator` on a closed brief (D-48) |
| `Price must be greater than 0!` | `BAD_REQUEST` | offer form (D-48) |
| `The agent must be one of your active agents!` | `BAD_REQUEST` | offer form (D-48) |
| `This offer can no longer be changed this way!` | `BAD_REQUEST` | offer status changes (D-48) |
| `You already have a pending offer on this brief: edit it instead!` | `BAD_REQUEST` | `createOffer` (D-48) |
| `This offer has expired!` | `BAD_REQUEST` | accept / decline / edit / withdraw an expired offer (D-48) |
| `You can send at most 20 offers in 24 hours!` | `BAD_REQUEST` | `createOffer` (D-48) |
| `You can send at most 20 invites in 24 hours!` | `BAD_REQUEST` | `inviteCreator` (D-48) |
| `Only an active creator can be invited!` | `BAD_REQUEST` | `inviteCreator` (D-48) |
| `A conversation can only be opened on a pending or accepted offer!` | `BAD_REQUEST` | `openConversation` (D-49) |
| `This conversation is read-only!` | `BAD_REQUEST` | `sendMessage` (D-49) |
| `Self subscription is denied!` | `BAD_REQUEST` | `subscribe` |
| `Not Allowed Request!` | `BAD_REQUEST` | liking yourself or your own product, saving your own brief (D-47) |
| `Please provide jpg, jpeg or png images!` | `BAD_REQUEST` | image upload |
| `Image must be at most 10 MB!` | `BAD_REQUEST` | image upload (Step 13a, D-41) |
| `The file is not a readable image!` | `BAD_REQUEST` | image upload (D-41) |
| `Image must be at most 50 megapixels!` | `BAD_REQUEST` | image upload (D-41) |
| `Message must be text of 1 to 3000 characters!` | chat `error` event; `BAD_REQUEST` from `sendMessage` (D-49) | chat |
| `You can send at most 1 message per second!` | chat `error` event; `BAD_REQUEST` from `sendMessage` (D-49) | chat |
| `Something went wrong!` | `INTERNAL_SERVER_ERROR` | server fault |
