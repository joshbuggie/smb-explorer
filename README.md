# SMB Explorer

Browse an SMB share from a browser and play its photos, videos and audio.
Files are streamed from the share byte for byte: nothing is transcoded,
resized, compressed or stored on the web server.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
```

For real use, build once and start the production server:

```bash
npm run build
npm start
```

The machine running the app must be able to reach the SMB server on TCP 445
(or the port you give). Phones and laptops only talk to the app.

Enter the server as `nas.local`, `192.168.1.20/Media`,
`smb://nas.local/Media/Photos` or `\\nas\Media`. Leave the share off to pick
from the shares the server lists. An empty username signs in as `guest`.

No share at hand? `dev/test-share` has a Samba container with sample media.

## How it works

- **SMB** — `@clinth/smb3-client`, a pure JavaScript SMB 2.1–3.1.1 client
  (NTLMv2, signing, encryption). One connection per signed-in account is
  pooled in `lib/smb.ts`, replaced if the server drops it, and closed after
  five idle minutes.
- **Streaming** — `pages/api/file/[...path].ts` answers `Range` requests with
  positioned SMB reads, so seeking in a video fetches only the bytes needed.
  It is a Pages Router API route because App Router route handlers strip
  `Content-Length`, which media players rely on.
- **Session** — the connection details are sealed with AES-256-GCM into an
  HTTP-only cookie (`lib/session-cookie.ts`). The key comes from
  `SESSION_SECRET`, or is generated into `.data/session-secret` on first run.
- **UI** — `app/browse/[[...path]]` renders a folder on the server;
  `components/file-browser.tsx` sorts, filters and opens the viewer. The open
  file is kept in the URL (`?view=`), so Back closes it and links are shareable.

## Limits

- A format plays only if the browser can decode it. HEIC photos, most MKV/AVI
  and HEVC video depend on the browser; the viewer offers a download instead.
- Kerberos-only servers are not supported; the account must allow NTLMv2.
- Anyone who can open the app can make its host connect to SMB servers that
  host can reach. Run it on a network you trust, or behind your own sign-in.
  Serve it over HTTPS if it leaves your LAN: the session cookie carries the
  (encrypted) share password.
