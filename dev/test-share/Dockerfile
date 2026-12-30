# Base image pinned by release and digest. Alpine deletes a package build from
# its repository once a newer one replaces it, so an exact package revision
# would stop installing; the packages are held to their release series instead
# (built and tested with samba 4.21.9-r1 and ffmpeg 6.1.2-r2).
FROM alpine:3.22.8@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
RUN apk add --no-cache "samba=~4.21" "ffmpeg=~6.1"
RUN adduser -D -H media && (printf 'testpass123\ntestpass123\n' | smbpasswd -a -s media)
RUN mkdir -p "/share/Photos/2025 Trip" "/share/Videos" "/share/Music" "/share/Empty" "/share/Weird names" \
 && cd /share \
 && ffmpeg -loglevel error -f lavfi -i testsrc2=size=1920x1080 -frames:v 1 "Photos/IMG_0001.jpg" \
 && ffmpeg -loglevel error -f lavfi -i smptebars=size=1600x1200 -frames:v 1 "Photos/IMG_0002.jpg" \
 && ffmpeg -loglevel error -f lavfi -i mandelbrot=size=1080x1920 -frames:v 1 "Photos/IMG_0010 portrait.png" \
 && ffmpeg -loglevel error -f lavfi -i rgbtestsrc=size=800x600 -frames:v 1 "Photos/2025 Trip/beach día 1.webp" \
 && ffmpeg -loglevel error -f lavfi -i testsrc=size=640x480 -frames:v 1 "Photos/2025 Trip/photo #2 100%.jpg" \
 && ffmpeg -loglevel error -f lavfi -i testsrc2=duration=30:size=1280x720:rate=30 -f lavfi -i sine=frequency=440:duration=30 -c:v libx264 -pix_fmt yuv420p -b:v 4M -c:a aac -movflags +faststart "Videos/clip 720p.mp4" \
 && ffmpeg -loglevel error -f lavfi -i testsrc=duration=10:size=640x360:rate=30 -c:v libvpx-vp9 -pix_fmt yuv420p -b:v 1M "Videos/short.webm" \
 && ffmpeg -loglevel error -f lavfi -i testsrc2=duration=8:size=640x360:rate=30 -c:v libx264 -pix_fmt yuv420p "Videos/matroska.mkv" \
 && ffmpeg -loglevel error -f lavfi -i sine=frequency=330:duration=12 -c:a libmp3lame "Music/tone.mp3" \
 && printf 'hello from the share\n' > "notes.txt" \
 && printf '<script>document.title="xss"</script><h1>html on share</h1>' > "Weird names/page.html" \
 && printf '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><script>window.x=1</script><circle cx="100" cy="100" r="80" fill="teal"/></svg>' > "Weird names/vector.svg" \
 && printf 'x' > ".hidden-file" \
 && for i in $(seq 1 12); do printf 'x' > "Weird names/file $i.bin"; done \
 && head -c 5000000 /dev/urandom > "Videos/not really a video.avi" \
 && chown -R media /share
RUN printf '[global]\n  server role = standalone server\n  map to guest = never\n  server min protocol = SMB2_10\n  log level = 1\n  load printers = no\n  disable spoolss = yes\n[Media]\n  path = /share\n  read only = yes\n  valid users = media\n[Private$]\n  path = /share/Empty\n  valid users = media\n' > /etc/samba/smb.conf
EXPOSE 445
CMD ["smbd", "--foreground", "--no-process-group", "--debug-stdout"]
