# Test share

A throwaway Samba server with sample photos, videos, music and awkward file
names. It is for trying SMB Explorer without a real NAS, and it is what the
integration tests run against.

```bash
npm run test:share
```

That builds the image and starts it; the long form is:

```bash
docker build -t smbx-test-samba dev/test-share
docker run -d --rm --name smbx-test-samba -p 127.0.0.1:4450:445 smbx-test-samba
```

Then connect in the app with:

| Field           | Value                  |
| --------------- | ---------------------- |
| Server or share | `localhost:4450/Media` |
| Username        | `media`                |
| Password        | `testpass123`          |

Stop it with `npm run test:share:stop`. The account exists only inside the
container, which listens on this machine alone, so the password above is not
a secret.

## What is on it

| Folder          | For trying                                                                  |
| --------------- | --------------------------------------------------------------------------- |
| `Photos`        | Plain images, and a folder whose names have spaces, accents, `#` and `%`    |
| `Photos/Camera` | Photos with an embedded preview and without, one of each taken sideways     |
| `Videos`        | MP4, WebM and MKV clips, one recorded upright on a phone, one a second long, plus a file that only claims to be a video |
| `Music/Album`   | Numbered tracks to play in order, one of which is not really audio          |
| `Archive`       | Nested folders to search, including `Locked`, which the account cannot open |
| `Weird names`   | An HTML page and an SVG with scripts in them, and files that sort naturally |
| `Empty`         | An empty folder; also shared as the hidden share `Private$`                 |

Everything is generated when the image is built (see the `Dockerfile`), so the
tests can rely on exact names and sizes. After changing the `Dockerfile`,
stop the container and run `npm run test:share` again.
