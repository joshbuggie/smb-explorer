# Test share

A throwaway Samba server with sample photos, videos and awkward file names,
for trying SMB Explorer without a real NAS.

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

Stop it with `docker stop smbx-test-samba`. The account exists only inside
the container, which listens on this machine alone.
