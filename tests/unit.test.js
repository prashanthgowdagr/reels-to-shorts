'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const instagram = require('../lib/instagram');
const youtube = require('../lib/youtube');

test('isInstagramUrl accepts real reel/post URLs only', () => {
  for (const u of [
    'https://www.instagram.com/reel/ABC123/',
    'https://instagram.com/reel/ABC-1_x/?igsh=abc&utm=1',
    'https://www.instagram.com/reels/XYZ',
    'https://www.instagram.com/p/Cx1/',
  ]) assert.equal(instagram.isInstagramUrl(u), true, u);
  for (const u of [
    'https://www.instagram.com/reel/x/ --exec "touch /tmp/p"',
    'https://www.instagram.com/reel/x/\n--exec',
    'https://evil.com/?https://instagram.com/reel/x/',
    'https://www.instagram.com.evil.com/reel/x/',
    '--version', '', null, undefined,
  ]) assert.equal(instagram.isInstagramUrl(u), false, String(u));
});

test('hashtagsToTags lowercases, dedupes and keeps non-latin tags', () => {
  assert.equal(instagram.hashtagsToTags('Hi #Karnataka #trek #Karnataka #ಬೆಂಗಳೂರು'), 'karnataka, trek, ಬೆಂಗಳೂರು');
  assert.equal(instagram.hashtagsToTags('no tags here'), '');
});

test('titleFromCaption uses the first real line, drops hashtags, caps at 90 chars', () => {
  assert.equal(instagram.titleFromCaption('Bandaje Falls #trek\n\nsecond line'), 'Bandaje Falls');
  assert.equal(instagram.titleFromCaption('#only #tags\nReal line'), 'Real line');
  assert.ok(instagram.titleFromCaption('x'.repeat(300)).length <= 90);
  assert.equal(instagram.titleFromCaption(''), '');
  assert.equal(instagram.titleFromCaption('ಬೆಂಗಳೂರು ಸಂಜೆ #ಬೆಂಗಳೂರು'), 'ಬೆಂಗಳೂರು ಸಂಜೆ');
});

test('buildTags strips #, <>, blanks and stays under the 500-char YouTube cap', () => {
  assert.deepEqual(youtube.buildTags('a, b c, #d, <e>, ,'), ['a', 'b c', 'd', 'e']);
  const many = Array.from({ length: 200 }, (_, i) => `tag-number-${i}`).join(',');
  const out = youtube.buildTags(many);
  assert.ok(out.join(',').length <= 500);
  assert.ok(out.length > 10);
});
