# Print Studio API and go-live

The website is the customer side of the 3D print shop. The Mac app (TechCraft Print Studio) is the owner's back office and talks to the website with its own key.

## Try the Mac app without the website

```
npm run mock-api          # same as: node scripts/dev-mock-api/server.mjs
```

It listens on `http://localhost:4010`, keeps everything in memory (two sample orders, one design request) and prints a sample key (`tcs_...`) when it starts. In the Mac app open Connect, Advanced, set the address to `http://localhost:4010`, paste the key. For a fixed key: `MOCK_KEY=tcs_test npm run mock-api`. Restarting resets the data. Files are served from `/mock-storage/...` on the same port.

## Owner API (what the Mac app calls)

Every owner call sends `Authorization: Bearer tcs_...`. Errors are `{error, code}`. Money is whole baht and credits.

| Call | Notes |
|---|---|
| `GET /api/studio/me` | `{shop, keyName, counts:{newOrders,newRequests}}` |
| `GET /api/studio/orders?status=&since=` | newest 200. `since` is an ISO time, matched on `updatedAt` |
| `GET /api/studio/orders/:id` | `{order, file:{url,fileName,bytes}\|null}`, link valid 10 minutes |
| `PATCH /api/studio/orders/:id` | `{status?, trackingNumber?, adminNote?}`. Forward only: pending, accepted, printing, packed, shipped, delivered. `cancelled` before shipping refunds once. Bad move: 409 `BAD_TRANSITION` |
| `GET /api/studio/requests`, `GET /api/studio/requests/:id` | detail adds `images:[signed urls]` |
| `POST /api/studio/uploads` | `{kind:'model'\|'image', contentType, bytes}` gives `{path, upload:{url,method:'PUT',headers}}`. PUT the bytes to the url. Models go under `studio/`, pictures under `pics/` (public bucket `3d-products`) |
| `POST /api/studio/requests/:id/proof` | `{message, modelPath, imagePath, material, color, infillPercent, priceThb\|null}`. `modelPath` must start with `studio/`. `null` price: the server measures the STL and prices it. A number is the print price in baht; shipping (50) is added on top |
| `GET/POST /api/studio/products`, `GET/PATCH /api/studio/products/:id` | `{nameEn,nameTh,descriptionEn,descriptionTh,modelPath,imagePaths[],materials[],colors[],priceMode:'auto'\|'fixed',priceThb?,active}`. Automatic price needs an STL the server can measure. To go on sale a product needs a model and a picture |

Details the contract left open, as built:
- `StudioOrder` has the contract fields plus `tokenCost`; `quote` also holds `printThb`, `shippingThb`, `gramsEach`, `hoursEach`, `version`. `stats` is `{volumeMm3, areaMm2, sizeMm:[x,y,z], triangles, bytes, fileName}`. Orders made before this release have `stats`, `quote`, `address` and `contact` as `null`.
- `StudioRequest.proof` is `{message, imageUrl, material, color, infillPercent, priceThb, shippingThb, totalThb, tokens, grams, hours, sentAt}`. `contact` name and phone can be empty.
- Proof pictures live in the public bucket (unguessable names). Customer photos on requests are private and given as signed links.
- Fixed prices (products and proofs) are per piece, without shipping.

## Customer API (Bearer = the customer's Supabase access token)

No token: `GET /api/3d/pricing`, `GET /api/3d/products`, `GET /api/3d/products/:id?quantity=`.
With token: `POST /api/3d/uploads` (STL up to 50 MB; `kind:'image'` plus `contentType` for photos is an addition to the contract), `POST /api/3d/uploads/:id/measure`, `GET /api/3d/uploads/:id?infillPercent=&quantity=` (re-price and preview link), `POST /api/3d/orders` (needs `idempotencyKey`; 402 `INSUFFICIENT_TOKENS` also returns `balance`, `needed`, `missing`), `GET /api/3d/orders`, `POST|GET /api/3d/requests`, `POST /api/3d/requests/:id/decline`. Accepting a proof is `POST /api/3d/orders` with `kind:'request'` and `refId` = the request id. Wallet: `GET /api/3d/wallet/balance`, `POST /api/3d/wallet/create-checkout` (`packId`, `locale`, optional `returnTo` under `/<locale>/3d-studio`). AI: `POST /api/3d/meshy/generate`, `POST /api/3d/meshy/image-to-3d` (`{uploadId}`), `GET /api/3d/meshy/status/:jobId`; the limit is `MESHY_DAILY_LIMIT` per customer per Bangkok day, default 5.

## Go-live, step by step (owner)

1. **Replace old secrets first.** Old files in this repository's history contained a Supabase service key, a GitHub token and a Gmail app password. They are removed from the files in this branch but stay in git history. Make new ones (Supabase: Project settings, API, reset the service role key; GitHub: delete the token; Google: delete the app password) and keep them only in the Vercel settings.
2. **Back up, then run the database change.** Supabase, SQL editor: paste all of `supabase/migrations/20261212_print_studio.sql` and press Run. It is safe to run twice and deletes nothing. It closes the credit loophole, makes a top-up add to the balance once per payment, and creates the new tables and the `3d-products` picture bucket. Duplicate old top-up lines, if any, are kept and marked `#duplicate`. Balances already wrong because of the old top-up bug are not repaired: look at table `user_tokens` for customers who topped up more than once.
3. **Vercel environment variables** (Project, Settings, Environment Variables), then redeploy: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (the new one), `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `NEXT_PUBLIC_SITE_URL`. Optional: `ADMIN_EMAIL`, `MESHY_API_KEY`, `MESHY_DAILY_LIMIT`.
4. **Stripe:** the webhook for `/api/webhooks/stripe` must send `checkout.session.completed` (and may send `checkout.session.async_payment_succeeded`).
5. **Deploy** the branch to Vercel as usual. Open `/en/3d-studio`; it should say there are no ready designs yet.
6. **Make a key:** sign in as the shop admin, open `/en/admin/3d`, Connect the Mac app, name the Mac, Make a key, copy it at once (it is shown only once).
7. **Connect the Mac app:** paste the website address and the key. Revoke a key on the same page if a Mac is lost.
8. **Publish a first design** from the app, then place one test order with a small top-up and cancel it to see the refund.

## What was not tested against real services

The code and SQL were tested with fakes and a local Postgres (PGlite). Nothing touched the live Supabase, Stripe or Vercel. Signed upload links (`createSignedUploadUrl` then a PUT) and Stripe Checkout follow their documentation but have not run end to end: do step 8 before announcing.
