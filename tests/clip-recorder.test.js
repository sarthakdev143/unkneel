// The saveable Play of the Match clip (CONTRACT 7.5): the mime ladder, the download name, and the recorder's
// lifecycle over a fake MediaRecorder (never a real encode): silent failure everywhere, a blob only from a
// recording that actually captured frames.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLIP_MIMES, pickClipMime, clipFilename, createClipRecorder } from '../client/src/game/clipRecorder.js';

test('the mime ladder: vp9 webm first, then webm, then mp4, then the recorder default', () => {
  assert.deepEqual(CLIP_MIMES, ['video/webm;codecs=vp9', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4']);
  assert.equal(pickClipMime((m) => m.includes('vp9') || m === 'video/webm'), 'video/webm;codecs=vp9');
  assert.equal(pickClipMime((m) => m === 'video/webm'), 'video/webm');
  assert.equal(pickClipMime((m) => m.startsWith('video/mp4')), 'video/mp4;codecs=avc1');
  assert.equal(pickClipMime((m) => m === 'video/mp4'), 'video/mp4');
  // Nothing claimed: '' (the MediaRecorder's own default), and a checker that throws is no support.
  assert.equal(pickClipMime(() => false), '');
  assert.equal(pickClipMime(() => { throw new Error('no'); }), '');
  assert.equal(pickClipMime(null), '');
});

test('the download name follows the container the recorder actually used', () => {
  assert.equal(clipFilename('video/webm;codecs=vp9'), 'unkneel-potm.webm');
  assert.equal(clipFilename('video/webm'), 'unkneel-potm.webm');
  assert.equal(clipFilename('video/mp4;codecs=avc1'), 'unkneel-potm.mp4');
  assert.equal(clipFilename('video/mp4'), 'unkneel-potm.mp4');
  assert.equal(clipFilename(''), 'unkneel-potm.webm');
  assert.equal(clipFilename(null), 'unkneel-potm.webm');
});

/** A fake MediaRecorder + canvas stream + object URLs, recording what the clip recorder did with them. */
function rig({ supported = () => true, failConstruct = false, hidden = false } = {}) {
  const calls = { streams: 0, starts: [], stops: 0, urls: [], revoked: [] };
  class FakeMediaRecorder {
    constructor(stream, opts) {
      if (failConstruct) throw new Error('no encoder');
      this.stream = stream;
      this.opts = opts;
      this.mimeType = opts?.mimeType || 'video/webm';
      this.state = 'inactive';
      FakeMediaRecorder.last = this;
    }
    static isTypeSupported(m) { return supported(m); }
    start(timeslice) {
      this.state = 'recording';
      calls.starts.push(timeslice);
    }
    stop() {
      this.state = 'inactive';
      calls.stops++;
      // Like the real one: the last chunk, then stop.
      this.ondataavailable?.({ data: new Blob(['tail'], { type: this.mimeType }) });
      this.onstop?.();
    }
    feed(text) { this.ondataavailable?.({ data: new Blob([text], { type: this.mimeType }) }); }
  }
  const canvas = {
    captureStream(fps) {
      calls.streams++;
      calls.fps = fps;
      return { tracks: [{ stop() { calls.trackStops = (calls.trackStops || 0) + 1; } }] };
    },
  };
  const rec = createClipRecorder({
    canvas,
    MediaRecorder: FakeMediaRecorder,
    hidden: () => hidden,
    urls: {
      createObjectURL: (blob) => { const u = `blob:fake-${calls.urls.length}`; calls.urls.push(u); return u; },
      revokeObjectURL: (u) => calls.revoked.push(u),
    },
  });
  return { rec, calls, FakeMediaRecorder };
}

test('lifecycle: captureStream(30), the chosen mime, chunks into one blob URL on stop', async () => {
  const { rec, calls, FakeMediaRecorder } = rig({ supported: (m) => m === 'video/webm' });
  assert.equal(rec.start(), true);
  assert.equal(calls.fps, 30);
  assert.equal(FakeMediaRecorder.last.opts.mimeType, 'video/webm', 'the ladder pick is what the recorder gets');
  assert.equal(rec.recording, true);
  FakeMediaRecorder.last.feed('head');
  const clip = await rec.stop();
  assert.equal(rec.recording, false);
  assert.ok(clip.blob instanceof Blob);
  assert.equal(clip.blob.type, 'video/webm');
  assert.equal(clip.blob.size, 8, 'both chunks (head + the tail stop flushes) are in the blob');
  assert.equal(clip.mime, 'video/webm');
  assert.equal(clip.filename, 'unkneel-potm.webm');
  assert.equal(clip.url, 'blob:fake-0');
  assert.equal(calls.trackStops, 1, 'the canvas stream is released');
  rec.dispose();
  assert.deepEqual(calls.revoked, ['blob:fake-0'], 'dispose revokes the held URL');
});

test('an mp4-only browser (Safari) gets an mp4 clip and an mp4 name', async () => {
  const { rec, FakeMediaRecorder } = rig({ supported: (m) => m.startsWith('video/mp4') });
  assert.equal(rec.start(), true);
  assert.equal(FakeMediaRecorder.last.opts.mimeType, 'video/mp4;codecs=avc1');
  FakeMediaRecorder.last.feed('x');
  const clip = await rec.stop();
  assert.equal(clip.mime, 'video/mp4;codecs=avc1');
  assert.equal(clip.filename, 'unkneel-potm.mp4');
});

test('no support is silent: hidden page, no captureStream, no MediaRecorder, a throwing encoder', async () => {
  assert.equal(rig({ hidden: true }).rec.start(), false, 'a hidden page records nothing');
  const noCanvas = createClipRecorder({ canvas: {}, MediaRecorder: class {} });
  assert.equal(noCanvas.start(), false);
  const noGlobals = createClipRecorder({ canvas: { captureStream: () => ({ tracks: [] }) }, MediaRecorder: undefined });
  assert.equal(noGlobals.start(), false);
  const boom = rig({ failConstruct: true });
  assert.equal(boom.rec.start(), false, 'a recorder that will not construct never breaks the replay');
  assert.equal(await boom.rec.stop(), null);
  assert.equal(boom.calls.urls.length, 0);
});

test('abort discards: nothing is kept, no URL is made', async () => {
  const { rec, calls, FakeMediaRecorder } = rig();
  rec.start();
  FakeMediaRecorder.last.feed('partial');
  assert.equal(await rec.abort(), null);
  assert.equal(rec.recording, false);
  assert.equal(rec.clip, null);
  assert.equal(calls.urls.length, 0, 'a skipped replay leaves no clip behind');
});
