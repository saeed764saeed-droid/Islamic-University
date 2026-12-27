# Local-First UX and Library Management Updates

## Changes
- Public-library push notifications now trigger a delta-only sync immediately while the app is active; opening a library notification also triggers the delta sync.
- The app checks freshness on startup, when returning to foreground, and every six hours while active (within the requested 24-hour window); manual refresh remains immediate.
- All-lessons search remains local-first. If the complete entered phrase has no local match, the user can explicitly press a server-search button; the full trimmed phrase is sent once to a public-only search endpoint.
- Added a Cloudflare Worker endpoint for searching approved public lessons only. Private, premium, and unapproved lessons are excluded.
- Bulk lesson management now offers a destination scholar selector. The move action stores the selected scholar along with section and folder.
- Lesson detail title is centered in a framed green-and-gold panel; the primary audio/PDF action icons use consistent square tiles.

## Safety
- No D1 schema migration was introduced.
- Existing accounts, permissions, lesson IDs, media references, and storage layout are preserved.
- Cloudflare deployment and Android device testing are still required before production use.
