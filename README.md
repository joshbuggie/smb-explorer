# SMB Explorer

Browse the folders on an SMB share (a NAS, a Windows or Samba share) from any
browser, and play the photos, videos and music on it. It works on a desktop, a
laptop and a phone.

Files are streamed from the share **exactly as stored**. The server never
transcodes, resizes or re-compresses anything, and keeps no copy.

## What it does

- **Browse** shares and folders as a list or a grid, sort by name, date or
  size, and filter by name.
- **Photos** open in a viewer you can zoom (pinch, double-tap, mouse wheel)
  and swipe through. Lists show the small preview that cameras and phones
  store inside each JPEG, so a folder of photos is recognisable at a glance.
- **Videos** play in the browser with seeking, and can go on to the next
  video in the folder by themselves.
- **Music** plays in a bar that stays put while you keep browsing, works
  through the folder track by track, and answers the lock-screen and headphone
  controls.
- **Search** looks through all the folders below the one you are in and shows
  matches as it finds them.
- Anything the browser cannot open is offered as a download.

## Run it

You need [Node.js](https://nodejs.org) (developed and tested with 26.3, see
`.nvmrc`) on a machine that can reach the SMB server on TCP port 445, or
whichever port you give. Phones and laptops only talk to the app.

```bash
npm ci
npm run build
npm start        # http://localhost:3000
```

For development, `npm run dev` starts it with live reload.

On the first screen, enter the server as `nas.local`, `192.168.1.20/Media`,
`smb://nas.local/Media/Photos` or `\\nas\Media`. Leave the share off to pick
from the shares the server lists. Leaving the username empty signs in as
`guest`.

No share at hand? [`dev/test-share`](dev/test-share) has a Samba container
with sample media.

## Before you put it on a network

SMB Explorer is built for a network you trust, such as your home LAN. Read
[SECURITY.md](SECURITY.md) before exposing it any further. In short:

- It has **no sign-in of its own**. Anyone who can open it can make its host
  connect to SMB servers that host can reach. Keep it on your LAN, or behind a
  VPN or a reverse proxy that asks for a login.
- It speaks **plain HTTP**. Put HTTPS in front of it if traffic leaves your
  network: you type the share password into it.
- After you connect, the server address and credentials are kept in an
  encrypted, HTTP-only cookie for seven days. Set `SESSION_SECRET` to a long
  random value to control the key; otherwise one is generated into
  `.data/session-secret`.
- It only ever reads from the share.

## Limits

- A file plays only if the browser can decode it. HEIC photos, most MKV and
  AVI files and HEVC video depend on the browser and device; the viewer says
  so and offers a download instead.
- List previews exist for JPEGs that carry an embedded preview (nearly all
  camera and phone photos) and for images under 1 MB. Other files show an
  icon: making previews for them would mean resizing on the server.
- Search reads folders one after another, because SMB has no search of its
  own. It stops after 5,000 folders, 300 matches or one minute, and says so.
- Kerberos-only servers are not supported; the account must allow NTLMv2.

## Tests

```bash
npm test                 # unit tests: no network, well under a second
npm run test:share       # start the Samba test share (needs Docker)
npm run build
npm run test:integration # the built app and the SMB code against that share
```

Before a release, one command runs everything in order and stops at the first
failure: lint, type check, unit tests, production build, integration tests.

```bash
npm run test:release
```

The test share has to be running for it. The same steps run on GitHub for
every push, pull request and version tag (`.github/workflows/ci.yml`).

What the suite covers: address and path handling, range requests, the session
cookie, finding embedded previews, the folder search, sign-in failures, and
the file, thumbnail and search endpoints of the built app, including that a
file arrives byte for byte as it is on the share. What it does not cover:
anything that needs a real browser, such as touch gestures, playback and the
layout. Those are checked by hand.

## How it works

- **SMB**: [`@clinth/smb3-client`](https://www.npmjs.com/package/@clinth/smb3-client),
  a pure JavaScript SMB 2.1 to 3.1.1 client. One connection per signed-in
  account is pooled in `lib/smb.ts`, replaced if the server drops it, and
  closed after five idle minutes.
- **Streaming**: `pages/api/file/[...path].ts` answers `Range` requests with
  positioned SMB reads, so seeking in a video fetches only the bytes needed.
  The endpoints under `pages/api` are Pages Router routes because App Router
  route handlers drop `Content-Length`, which media players rely on.
- **Previews**: `lib/exif.ts` finds the preview inside a JPEG's EXIF block and
  `pages/api/thumb` sends those bytes as they are. For a photo taken sideways
  it puts 36 bytes carrying the orientation in front, and nothing else.
- **Search**: `lib/search.ts` walks the folders nearest first and
  `pages/api/search.ts` streams matches as lines of JSON.
- **Session**: `lib/session-cookie.ts` seals the connection details with
  AES-256-GCM.
- **Interface**: `app/browse/[[...path]]` renders a folder on the server;
  `components/` holds the file list, the viewer and the audio player. The
  open file is kept in the URL (`?view=`), so Back closes it and a link to a
  photo or video can be shared.

Built with Next.js, React and Tailwind CSS. Every dependency is pinned to an
exact version.

## License

[MIT](LICENSE).
