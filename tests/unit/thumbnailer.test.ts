import { describe, expect, it } from "vitest";
import { ffmpegArguments, orientationFilter, THUMB_SIZE } from "@/lib/thumbnailer";

const URL = "http://127.0.0.1:5000/token";
const valueAfter = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe("orientationFilter", () => {
  it("leaves an upright picture alone", () => {
    expect(orientationFilter(1)).toBeNull();
    expect(orientationFilter(0)).toBeNull();
    expect(orientationFilter(9)).toBeNull();
  });

  it("turns the two orientations phones produce the right way", () => {
    // 6: the top of the scene is on the sensor's right, so turn clockwise.
    expect(orientationFilter(6)).toBe("transpose=clock");
    expect(orientationFilter(8)).toBe("transpose=cclock");
    expect(orientationFilter(3)).toBe("hflip,vflip");
  });

  it("has a different answer for each of the other orientations", () => {
    const filters = [2, 3, 4, 5, 6, 7, 8].map(orientationFilter);
    expect(filters.every(Boolean)).toBe(true);
    expect(new Set(filters).size).toBe(7);
  });
});

describe("ffmpegArguments", () => {
  it("reads only from the address it is given, over HTTP", () => {
    const args = ffmpegArguments(URL, { kind: "video", at: 2 });
    expect(valueAfter(args, "-i")).toBe(URL);
    expect(valueAfter(args, "-protocol_whitelist")).toBe("http,tcp");
    expect(args).toContain("-nostdin");
  });

  it("opens media containers, and not formats that point at other addresses", () => {
    const formats = valueAfter(ffmpegArguments(URL, { kind: "video" }), "-format_whitelist").split(",");
    for (const format of ["mov", "matroska", "avi", "jpeg_pipe", "png_pipe"]) expect(formats).toContain(format);
    for (const format of ["hls", "concat", "dash", "applehttp", "lavfi", "rtsp", "sdp", "tedcaptions"]) {
      expect(formats).not.toContain(format);
    }
  });

  it("writes one small JPEG to standard output", () => {
    const args = ffmpegArguments(URL, { kind: "image" });
    expect(valueAfter(args, "-frames:v")).toBe("1");
    expect(args.slice(-5)).toEqual(["-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"]);
    expect(valueAfter(args, "-vf")).toContain(`min(${THUMB_SIZE},iw)`);
    expect(valueAfter(args, "-vf")).toContain("force_original_aspect_ratio=decrease");
  });

  it("seeks before opening a video, and not at all for a picture or the first frame", () => {
    const video = ffmpegArguments(URL, { kind: "video", at: 2 });
    expect(video.indexOf("-ss")).toBeGreaterThan(-1);
    expect(video.indexOf("-ss")).toBeLessThan(video.indexOf("-i"));
    expect(ffmpegArguments(URL, { kind: "video", at: 0 })).not.toContain("-ss");
    expect(ffmpegArguments(URL, { kind: "image", at: 2 })).not.toContain("-ss");
  });

  it("turns a JPEG itself, and leaves videos to ffmpeg's own handling of rotation", () => {
    const sideways = ffmpegArguments(URL, { kind: "image", orientation: 6 });
    expect(sideways).toContain("-noautorotate");
    expect(valueAfter(sideways, "-vf")).toMatch(/^transpose=clock,scale=/);

    const upright = ffmpegArguments(URL, { kind: "image", orientation: 1 });
    expect(upright).toContain("-noautorotate");
    expect(valueAfter(upright, "-vf")).toMatch(/^scale=/);

    expect(ffmpegArguments(URL, { kind: "video", at: 2 })).not.toContain("-noautorotate");
  });
});
