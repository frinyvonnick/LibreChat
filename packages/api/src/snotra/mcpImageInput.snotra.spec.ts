/**
 * Fork (snotra): an MCP tool image reaches the box model as an image, by configuration alone.
 * Upstream opens the image path of an OpenAI-compatible custom endpoint for the image types its
 * own `fileConfig.endpoints.<name>.supportedMimeTypes` lists. The list below is the one Snotra's
 * librechat.yaml gives the box endpoint, under its name and its former name.
 */
import type { ServerRequest } from '~/types';
import type * as t from '~/mcp/types';
import { resolveMCPImageInputMimeTypes } from '~/mcp/imageInput';
import { formatToolContent } from '~/mcp/parsers';

const boxMimeTypes = [
  '^(text\\/(x-c|x-csharp|tab-separated-values|x-c\\+\\+|x-h|x-java|html|markdown|x-php|x-python|x-script\\.python|x-ruby|x-tex|plain|css|vtt|javascript|csv|xml|calendar|x-lua))$',
  '^application\\/(vnd\\.ms-excel|msexcel|x-msexcel|x-ms-excel|x-excel|x-dos_ms_excel|xls|x-xls|vnd\\.openxmlformats-officedocument\\.spreadsheetml\\.sheet)$',
  '^(application\\/(epub\\+zip|csv|json|msword|pdf|x-tar|x-sh|x-zip-compressed|typescript|sql|yaml|x-parquet|vnd\\.apache\\.parquet|vnd\\.coffeescript|vnd\\.ms-word\\.document\\.macro[eE]nabled\\.12|vnd\\.openxmlformats-officedocument\\.(wordprocessingml\\.document|presentationml\\.(presentation|template)|spreadsheetml\\.sheet)|vnd\\.oasis\\.opendocument\\.(text|spreadsheet|presentation|graphics)|xml|zip))$',
  '^image\\/(jpeg|gif|png|webp|heic|heif)$',
  '^video\\/(mp4|avi|mov|wmv|flv|webm|mkv|m4v|3gp|ogv|quicktime)$',
  '^audio\\/(mp3|mpeg|mpeg3|wav|wave|x-wav|ogg|vorbis|mp4|m4a|x-m4a|flac|x-flac|webm|aac|wma|opus)$',
  '^image\\/(svg|svg\\+xml)$',
  '^message\\/rfc822$',
];

const req = {
  config: {
    fileConfig: {
      endpoints: {
        'Qwen4-35B-A3B': { supportedMimeTypes: boxMimeTypes },
        Inkling: { supportedMimeTypes: boxMimeTypes },
        agents: { supportedMimeTypes: boxMimeTypes },
      },
    },
  },
} as unknown as ServerRequest;

const capture: t.MCPToolCallResponse = {
  content: [
    { type: 'text', text: 'Capture of the canvas' },
    { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
  ],
};

describe('an MCP tool image on the box endpoint (fork snotra)', () => {
  it.each(['Qwen4-35B-A3B', 'Inkling'])('opens every MCP image type for %s', (endpoint) => {
    expect(resolveMCPImageInputMimeTypes(req, endpoint)).toEqual([
      'image/png',
      'image/jpeg',
      'image/gif',
      'image/webp',
    ]);
  });

  it('sends a capture as an image, and the tool text without its base64 data', () => {
    const imageInputMimeTypes = resolveMCPImageInputMimeTypes(req, 'Qwen4-35B-A3B');

    const [content, artifacts] = formatToolContent(capture, 'Qwen4-35B-A3B' as t.Provider, {
      imageInputMimeTypes,
    });

    expect(content).toBe('Capture of the canvas');
    expect(artifacts).toEqual({
      content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }],
    });
  });
});
