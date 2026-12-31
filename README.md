# SMB Explorer

Browse the folders on an SMB share (a NAS, a Windows or Samba share) from any
browser, and play the photos, videos and music on it. It works on a desktop, a
laptop and a phone.

What you open is streamed from the share **exactly as stored**: photos,
videos and music are never transcoded, resized or re-compressed, and no copy
of them is kept. The only thing the server makes and keeps is the small
preview pictures in the file list.

## What it does

- **Browse** shares and folders as a list or a grid, sort by name, date or
  size, and filter by name.
- **Photos** open in a viewer you can zoom (pinch, double-tap, mouse wheel)
  and swipe through.
- **Videos** play in the browser with seeking, and can go on to the next
  video in the folder by themselves.
- **Previews** of photos and videos in the list and grid, so a folder is
  recognisable at a glance, including videos the browser itself cannot play.
- **Music** plays in a bar that stays put while you keep browsing, works
  through the folder track by track, and answers the lock-screen and headphone
  controls.
- **Search** looks through all the folders below the one you are in and shows
  matches as it finds them.
- Anything the browser cannot open is offered as a download.
- **A sign-in of its own**, if you give it one, so that nobody on your network
  can use the app without the app's username and password.

## Run it

You need [Node.js](https://nodejs.org) (developed and tested with 26.3, see
`.nvmrc`) on a machine that can reach the SMB server on TCP port 445, or
whichever port you give. Phones and laptops only talk to the app.

[ffmpeg](https://ffmpeg.org) is optional but recommended: with it on that
machine, the app draws previews of videos and of photos that carry none of
their own. Without it everything else works, and lists show only the previews
cameras store inside their JPEGs.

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

### Settings

All are optional environment variables.

| Variable             | What it does                                                        | Default                  |
| -------------------- | ------------------------------------------------------------------- | ------------------------ |
| `APP_USERNAME`       | With `APP_PASSWORD`, switches on the app's own sign-in              | none: no sign-in         |
| `APP_PASSWORD`       | The password for it; pick a long one                                | none: no sign-in         |
| `SESSION_SECRET`     | The secret that sign-ins are encrypted with                         | generated into `.data/`  |
| `THUMB_CACHE_DIR`    | Where previews are kept                                             | `.data/thumbs`           |
| `THUMB_CACHE_MAX_MB` | How much room previews may take; the least used go first. 0 keeps none | `500`                 |
| `FFMPEG_PATH`        | The ffmpeg program to use                                           | `ffmpeg` on the `PATH`   |

To ask for a username and password before anything else, start it with both
set:

```bash
APP_USERNAME=you APP_PASSWORD='a long passphrase' npm start
```

A browser that signs in stays signed in for 30 days. Changing either value
signs everyone out. If only one of the two is set, the app lets nobody in and
says so.

### Run it in Docker

The repository has a `Dockerfile` for the app (with ffmpeg, running as a user
without privileges) and two ways to run it:

| File                     | What you get                                                          |
| ------------------------ | --------------------------------------------------------------------- |
| `compose.yaml`           | The regular setup: the app on the Docker host, for you to pass on      |
| `compose.tailscale.yaml` | The app at an HTTPS address inside your Tailscale tailnet, nowhere else |

In both, the session key and the previews live in a volume that only the
app's container mounts, and the rest of its filesystem is read-only. Settings
go in a file named `.env` next to the compose files:

```bash
cp .env.example .env && chmod 600 .env
```

#### The regular setup

```bash
docker compose up -d --build
```

That gives you the app at `http://127.0.0.1:3000` on the Docker host, and
nowhere else on your network. How other devices reach it is your choice.
Common ones are a reverse proxy with HTTPS on the host, or a VPN that the host
and your devices share. To put it straight on the network over plain HTTP
instead, set `PUBLISH_ADDRESS` to `0.0.0.0`. Whichever you pick, read the
next section first.

| Variable          | What it does                                   | Default     |
| ----------------- | ---------------------------------------------- | ----------- |
| `PUBLISH_ADDRESS` | The address on the Docker host it is opened at | `127.0.0.1` |
| `PUBLISH_PORT`    | The port on the Docker host                    | `3000`      |
| `APP_USERNAME`    | With `APP_PASSWORD`, the app's own sign-in     | none        |
| `APP_PASSWORD`    | The password for it                            | none        |

**Other containers on the same host.** A published port can be opened by the
other containers on that host, even one published to `127.0.0.1` and even
though the app has a network to itself (checked with Docker 29). The app's
own sign-in is then what keeps them out. To close it to them altogether,
publish no port and let one container of your choice, a reverse proxy or a VPN
client, join the app's network. Put this in a file named
`compose.override.yaml` next to `compose.yaml` (it needs Docker Compose 2.24
or later, and git ignores it):

```yaml
services:
  app:
    ports: !reset []

  proxy:
    image: your-proxy-or-vpn-image
    networks:
      - smbx
```

That container reaches the app at `http://app:3000`. Containers outside the
network get no answer. Programs running directly on a Linux Docker host can
still reach a container's address.

#### With Tailscale

This pairs the app with a [Tailscale](https://tailscale.com) container. No
port is published, and the app listens only on a loopback address the two
containers share, so other containers cannot open it, not even one that joins
their network. The way in is the tailnet address, over HTTPS.

1. In the Tailscale admin console, turn on MagicDNS and HTTPS certificates
   (DNS page) and create an auth key (Settings, Keys).
2. Put the key in `.env` as `TS_AUTHKEY`. `TS_HOSTNAME` is the name it gets
   in your tailnet (`smb-explorer` unless you change it), and `APP_USERNAME`
   and `APP_PASSWORD` work as in the regular setup.
3. Build and start both containers.

   ```bash
   docker compose -f compose.tailscale.yaml up -d --build
   ```

4. From a device in your tailnet, open `https://<name>.<your-tailnet>.ts.net`.
   The first visit can take a moment while Tailscale fetches the certificate.
5. Remove the auth key from `.env`. It is only used the first time; the
   Tailscale container keeps its sign-in in a volume.

This setup has been run on a real tailnet with the Tailscale release pinned
in the file. It is not part of the automated tests, which cannot join a
tailnet, so after changing that release check that the address still answers.

#### Either way

- Give the SMB server by IP address, or by a name the Docker host's DNS knows.
  Names ending in `.local` do not resolve inside a container.
- Anything that can use the Docker socket, and root on the host, can read
  every volume and every container's settings, including the password in
  `.env`. Keeping containers apart does not help against those.
- To update: pull the new code and run the same command again. The volumes
  are kept. Removing the `smbx-data` volume signs everyone out and drops the
  previews.
- Both setups use the same data volume. To change from one to the other, stop
  the first with its own file and `down` in place of `up -d --build`, then
  start the second.

## Before you put it on a network

SMB Explorer is built for a network you trust, such as your home LAN. Read
[SECURITY.md](SECURITY.md) before exposing it any further. In short:

- Out of the box it has **no sign-in of its own**. Anyone who can open it can
  make its host connect to SMB servers that host can reach, and browse any
  share that allows guests. Set `APP_USERNAME` and `APP_PASSWORD` to close
  that, or keep it behind a VPN or a reverse proxy that asks for a login.
- It speaks **plain HTTP**. Put HTTPS in front of it if traffic leaves your
  network: you type the app's password and the share's password into it.
- After you connect, the server address and credentials are kept in an
  encrypted, HTTP-only cookie for seven days. Set `SESSION_SECRET` to a long
  random value to control the key; otherwise one is generated into
  `.data/session-secret`.
- It only ever reads from the share.
- Previews of your photos and videos are kept on the machine running the app
  (a few kilobytes each, in `.data/thumbs`). Anyone who can read that folder
  can look at them.

## Limits

- A file plays only if the browser can decode it. HEIC photos, most MKV and
  AVI files and HEVC video depend on the browser and device; the viewer says
  so and offers a download instead.
- Previews need ffmpeg for videos and for photos without an embedded one,
  and ffmpeg has to be able to read the format; a file it cannot read shows an
  icon. The first visit to a folder is slower while its previews are made:
  each video is partly read from the share once.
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
every push, pull request and version tag (`.github/workflows/ci.yml`), where
the container image is built and started as well.

The integration tests need ffmpeg as well. What the suite covers: address and
path handling, range requests, the session cookie, the app's own sign-in
(what is closed without it, wrong passwords, the limit on attempts), previews
(embedded and drawn, their cache, and who may see them), the folder search,
sign-in failures, and the file, thumbnail and search endpoints of the built
app, including that a file arrives byte for byte as it is on the share. What
it does not cover:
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
- **Previews**: `pages/api/thumb` first looks for the preview a camera stored
  inside a JPEG (`lib/exif.ts`) and sends those bytes as they are. Otherwise
  `lib/thumbnailer.ts` has ffmpeg draw one: it offers the file to ffmpeg at a
  one-time address on the loopback interface, which answers range requests
  from the share, so only the part of a video that is needed gets read.
  `lib/thumb-cache.ts` keeps the results on disk. Before a preview is sent,
  cached or not, the share is asked about the file with the requester's own
  sign-in.
- **Search**: `lib/search.ts` walks the folders nearest first and
  `pages/api/search.ts` streams matches as lines of JSON.
- **Session**: `lib/session-cookie.ts` seals the connection details with
  AES-256-GCM.
- **App sign-in**: `lib/app-login.ts` checks the account and issues a sealed
  cookie; `pages/api/login.ts` takes the attempt and `lib/throttle.ts` slows
  down guessing. The check sits in the two functions every page and endpoint
  reads the session through, and in the step that connects to a share, so
  nothing reaches a share without it.
- **Interface**: `app/browse/[[...path]]` renders a folder on the server;
  `components/` holds the file list, the viewer and the audio player. The
  open file is kept in the URL (`?view=`), so Back closes it and a link to a
  photo or video can be shared.

Built with Next.js, React and Tailwind CSS. Every dependency is pinned to an
exact version.

## License

[MIT](LICENSE).
