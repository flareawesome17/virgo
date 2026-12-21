// Run: node --experimental-strip-types --test src/lib/chat-preview.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { previewLine, previewParts } from './chat-preview.ts';

const row = (over) => ({ lastMessage: 'Sent a photo', lastSender: 'Bea Cruz', isGroup: false, ...over });

describe('previewParts', () => {
  it('says "You:" for your own last line, in a direct chat and in a group', () => {
    assert.deepEqual(previewParts(row({ lastFromMe: true })), { who: 'You', text: 'Sent a photo' });
    assert.deepEqual(previewParts(row({ lastFromMe: true, isGroup: true, lastSender: 'Ana Reyes' })), {
      who: 'You',
      text: 'Sent a photo',
    });
  });

  it('leads with the first name of somebody else in a group', () => {
    assert.deepEqual(
      previewParts(row({ isGroup: true, lastSender: 'Marco Lim', lastMessage: 'Can we move the first look to 4?' })),
      { who: 'Marco', text: 'Can we move the first look to 4?' },
    );
    assert.equal(previewParts(row({ isGroup: true, lastSender: '  Marco  ' })).who, 'Marco');
  });

  it('has no prefix for the other person in a direct chat', () => {
    assert.deepEqual(previewParts(row({ lastFromMe: false })), { who: null, text: 'Sent a photo' });
  });

  it('shows what older servers showed when the field is missing', () => {
    assert.deepEqual(previewParts(row({})), { who: null, text: 'Sent a photo' });
    assert.equal(previewParts(row({ isGroup: true })).who, 'Bea');
  });

  it('names nobody when there is no sender, such as a notice', () => {
    assert.deepEqual(previewParts(row({ isGroup: true, lastSender: null, lastMessage: 'Jo joined' })), {
      who: null,
      text: 'Jo joined',
    });
    assert.equal(previewParts(row({ isGroup: true, lastSender: '   ' })).who, null);
  });

  it('says so when nothing has been said', () => {
    assert.deepEqual(previewParts(row({ lastMessage: null, lastFromMe: true })), {
      who: null,
      text: 'No messages yet',
    });
  });
});

describe('previewLine', () => {
  it('joins the two with a colon', () => {
    assert.equal(previewLine(row({ lastFromMe: true, lastMessage: 'See you Saturday!' })), 'You: See you Saturday!');
    assert.equal(previewLine(row({ isGroup: true, lastSender: 'Marco Lim', lastMessage: 'Hi' })), 'Marco: Hi');
    assert.equal(previewLine(row({})), 'Sent a photo');
  });
});
