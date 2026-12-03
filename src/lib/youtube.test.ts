import assert from "node:assert/strict";
import test from "node:test";

import { parseYouTubeId } from "./youtube.ts";

const id = "dQw4w9WgXcQ";

test("extracts YouTube IDs from standard and shortened watch links", () => {
  assert.equal(parseYouTubeId("https://www.youtube.com/watch?v=" + id), id);
  assert.equal(parseYouTubeId("https://youtu.be/" + id + "?si=share"), id);
});

test("extracts IDs from Shorts, live, mobile and privacy-enhanced embeds", () => {
  assert.equal(parseYouTubeId("https://www.youtube.com/shorts/" + id), id);
  assert.equal(parseYouTubeId("https://youtube.com/live/" + id), id);
  assert.equal(parseYouTubeId("https://m.youtube.com/watch?v=" + id), id);
  assert.equal(parseYouTubeId("https://www.youtube-nocookie.com/embed/" + id), id);
});

test("accepts a bare video ID and rejects malformed or unrelated URLs", () => {
  assert.equal(parseYouTubeId(id), id);
  assert.equal(parseYouTubeId("https://example.com/watch?v=" + id), null);
  assert.equal(parseYouTubeId("not-a-video-too-long"), null);
});
