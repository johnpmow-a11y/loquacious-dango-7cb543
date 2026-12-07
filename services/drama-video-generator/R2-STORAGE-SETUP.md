# Cloudflare R2 storage configuration

This project keeps Supabase as its database and retains the existing private
`aam-social-media` bucket for legacy media. R2 is intended for new generated
scenes and completed episodes after the R2 adapter is implemented and tested.

## Existing account details

- Cloudflare Account ID: `5bbebeae3f1cb1fa8a31cd1bc983be20`
- S3-compatible endpoint:
  `https://5bbebeae3f1cb1fa8a31cd1bc983be20.r2.cloudflarestorage.com`

The Cloudflare API token supplied separately is an account-management API
credential. It is **not** an S3 Access Key ID or S3 Secret Access Key and must
not be substituted for either credential below.

## Values still required

Create/use an R2 bucket in the existing Cloudflare account and an R2 S3 API
credential scoped to that bucket. Record these values in server-side secret
settings only:

| Variable | Value |
| --- | --- |
| `DRAMA_STORAGE_PROVIDER` | `r2` (select only after credentials and CORS are configured) |
| `R2_ACCOUNT_ID` | Existing Account ID above |
| `R2_BUCKET_NAME` | Existing bucket name |
| `R2_ACCESS_KEY_ID` | R2 S3 Access Key ID |
| `R2_SECRET_ACCESS_KEY` | R2 S3 Secret Access Key |
| `R2_ENDPOINT` | Existing endpoint above |
| `R2_REGION` | `auto` |

Do not commit credentials to Git, place them in `public/`, or expose them to
browser JavaScript. Configure them independently in the server-side runtime
that performs each operation (GPU worker, converter host, and Netlify
functions). Never place a service-role key or R2 secret in a public
environment variable.

## Browser upload CORS

When R2 is selected, the Admin Episode Library uploads the source video directly to a short-lived signed R2 PUT URL. Configure the bucket CORS policy to allow the exact production Admin Dashboard origin(s), the `PUT` method, and the `Content-Type` request header. Expose the `ETag` response header only if a future client upload workflow needs it. Do not use a wildcard origin for a credentialed browser workflow. Keep the signed URL short-lived; it is a temporary bearer URL.

## Safe migration approach

1. Keep current Supabase object paths readable for existing episodes and posts.
2. Upload new generated scene/episode objects to R2 using server-side S3
   credentials.
3. Store an explicit storage-provider marker with each new media reference so
   playback knows whether to sign a Supabase or R2 URL.
4. Use short-lived signed R2 playback URLs for private media unless an
   intentionally configured custom domain is selected.
5. Do not move or delete existing Supabase objects automatically.
6. Test upload, download, signed playback, range/stream playback, and deletion
   against a disposable test object before enabling R2 for production.

## Current status

This file documents the target configuration only. The R2 adapter, private episode staging upload, converter input/output, episode playback, social-feed playback, and admin storage controls now support R2 paths in code. Supabase remains the default unless `DRAMA_STORAGE_PROVIDER=r2` is configured. R2 is not live-tested: the bucket, S3 credentials, runtime secrets, and bucket CORS policy still need to be configured. Keep Supabase selected until those are in place and a disposable-object end-to-end test succeeds.
