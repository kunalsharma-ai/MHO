// Page videos set in MADP (src/data/siteVideos.js): MADP's link wins for its entry, everything else keeps the built-in video.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSiteVideos, setSiteVideos } from '../src/data/siteVideos.js';
import { CHANNEL_URL, DEFAULT_VIDEO, LEGAL_VIDEO, PAGE_VIDEOS, channelUrl, videoFor } from '../src/data/pageVideos.js';

const page = (rows) => ({ key: 'site-videos', body: [{ table: { head: ['Page', 'YouTube link'], rows } }] });

test('nothing from MADP: every page keeps its built-in video', () => {
  setSiteVideos(null);
  for (const [path, v] of Object.entries(PAGE_VIDEOS)) assert.equal(videoFor(path), v);
  assert.equal(videoFor('/'), DEFAULT_VIDEO);
  assert.equal(videoFor('/privacy'), LEGAL_VIDEO);
  assert.equal(channelUrl(), CHANNEL_URL);
});

test("MADP's link replaces only its own entry; bad rows are ignored", () => {
  setSiteVideos(readSiteVideos(page([
    ['/', 'https://youtu.be/9WwyCMOozsQ?t=1m5s'],
    ['/blog', 'https://www.youtube.com/watch?v=euWdgxLd0pk'],
    ['legal', 'https://vimeo.com/1'],
    ['channel', 'https://www.youtube.com/@MyHealthOpinions'],
  ])));
  assert.equal(videoFor('/').url, 'https://youtu.be/9WwyCMOozsQ?t=65');
  assert.equal(videoFor('/some-unlisted-page').url, 'https://youtu.be/9WwyCMOozsQ?t=65');
  assert.equal(videoFor('/'), videoFor('/'), 'same object on every render');
  assert.equal(videoFor("/").template, DEFAULT_VIDEO.template);
  assert.equal(videoFor('/blog/some-article').url, 'https://youtu.be/euWdgxLd0pk');
  assert.equal(videoFor('/privacy'), LEGAL_VIDEO);
  assert.equal(videoFor('/faq'), PAGE_VIDEOS['/faq']);
  setSiteVideos(null);
  assert.equal(videoFor('/'), DEFAULT_VIDEO);
});
