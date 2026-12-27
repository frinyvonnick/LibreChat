/**
 * Fork (snotra): assertions of the fake model that belong to the fork, kept out of
 * `fake-model.js` so the upstream file carries only an import and a call.
 */

/** `E2E_ASSERT_ATTACHED_FILE:<file name>` checks that the latest user message names the file in
 *  its attached files note, without echoing the name back into the history. */
const ASSERT_ATTACHED_FILE_MARKER = 'E2E_ASSERT_ATTACHED_FILE:';

/** The first word after the marker, as `getMarkerValue` of `fake-model.js` reads it. */
function markerValue(text, marker) {
  const markerIndex = text.indexOf(marker);
  if (markerIndex === -1) {
    return '';
  }
  return (
    text
      .slice(markerIndex + marker.length)
      .trim()
      .split(/\s+/, 1)[0] ?? ''
  );
}

function attachedFileAssertionResponses(latestUserText, text) {
  const filename = markerValue(text, ASSERT_ATTACHED_FILE_MARKER);
  if (!filename) {
    return null;
  }
  const notePrefix = `Attached files: ${JSON.stringify(filename)} (file_id: `;
  const noted = latestUserText.split('\n').some((line) => line.startsWith(notePrefix));
  return { responses: [noted ? 'E2E attached file noted' : 'E2E attached file not noted'] };
}

module.exports = { attachedFileAssertionResponses };
