# Security

## Reporting a problem

Please do not open a public issue for a security problem. Use **Report a
vulnerability** under this repository's **Security** tab, which opens a
private report that only the maintainers can read. Say what you did, what
happened, and what you expected instead; a request that reproduces it is the
most useful thing you can include.

Only the latest release is maintained.

## What the app protects, and what it leaves to you

SMB Explorer is meant to run on a network you trust, such as at home next to
the NAS it reads from. Knowing where its edges are matters more than any
individual fix:

- **It has no sign-in of its own.** Whoever can open the app can ask its host
  to connect to any SMB server that host can reach, with whatever credentials
  they type. Do not put it on the open internet as it is; keep it on your LAN,
  or behind a VPN or a reverse proxy that asks for a login first.
- **It speaks plain HTTP.** The share password travels from the browser to the
  app when you connect. Put HTTPS in front of it (a reverse proxy does this)
  whenever the traffic leaves a network you control.
- **Credentials live in the browser, encrypted.** After connecting, the server
  address, username and password are sealed with AES-256-GCM into an HTTP-only
  cookie that lasts seven days. The key is `SESSION_SECRET` if you set it;
  otherwise one is generated into `.data/session-secret`. Anyone with that key
  and a cookie can read the password, so keep both private. Changing the key
  signs everyone out.
- **Access is read-only and is the account's own.** The app only lists and
  reads. What a person can see is decided by the SMB server for the account
  they signed in with; the app adds no access of its own.
- **Files from a share are never run as part of the site.** Media is sent with
  its real type, everything else is sent as a download, and every file
  response carries `nosniff` and a sandboxing Content-Security-Policy.
- **Previews are kept on the app's machine.** The small pictures in the file
  list are stored in `.data/thumbs` (or `THUMB_CACHE_DIR`), readable only by
  the account that runs the app. They are not encrypted: whoever can read
  that folder can look at them. Set `THUMB_CACHE_MAX_MB=0` to keep none. A
  preview is only sent after the share has confirmed, for the requester's own
  sign-in, that they may see the file.
- **ffmpeg reads files from the share.** When ffmpeg is installed it decodes
  photos and videos to draw previews, so a file on a share you browse is
  handed to ffmpeg. Keep ffmpeg up to date, as you would any program that
  opens files you did not make. The app limits it to media container formats
  and to this machine's own loopback address, gives it none of the app's
  environment, and stops it after 30 seconds.
- **Other accounts on the app's machine.** While a preview is being drawn, the
  file is reachable at a random one-time address on the loopback interface,
  and that address is visible in the process list. Another user logged in to
  the same machine could read that one file during those seconds. Run the app
  on a machine, or in a container, that you do not share.

Reports about these edges being crossed are very welcome: reading outside the
share's folders, getting a file to execute in the app's origin, recovering
credentials without the key, or reaching the file, thumbnail or search
endpoints without a session.
