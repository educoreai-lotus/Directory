/**
 * OpenAIAPIClient regression tests — current retry/timeout/prompt-parameter behavior.
 * Isolation: axios and config are mocked before requiring the client.
 * No real network. Fake API key only.
 */

jest.mock('axios');
jest.mock('../../config', () => ({
  openai: {
    apiKey: 'test-fake-openai-key-not-real'
  }
}));

const axios = require('axios');
const OpenAIAPIClient = require('../../infrastructure/OpenAIAPIClient');

describe('OpenAIAPIClient regression', () => {
  let client;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    client = new OpenAIAPIClient();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function chatResponse(content) {
    return {
      status: 200,
      statusText: 'OK',
      headers: {},
      data: {
        id: 'chatcmpl-test',
        model: 'gpt-6-luna',
        choices: [{ message: { content } }],
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 }
      }
    };
  }

  function axiosError({ status, message, code, providerCode, providerType }) {
    const error = new Error(message || 'Request failed');
    if (status != null) {
      error.response = {
        status,
        statusText: 'Error',
        headers: {},
        data: {
          error: {
            message: message || 'error',
            ...(providerCode ? { code: providerCode } : {}),
            ...(providerType ? { type: providerType } : {})
          }
        }
      };
    }
    if (code) {
      error.code = code;
    }
    error.config = { url: 'https://api.openai.com/v1/chat/completions', method: 'post' };
    return error;
  }

  // ---------------------------------------------------------------------------
  // Request shape: models, temperature, reasoning_effort, max_completion_tokens, timeouts
  // ---------------------------------------------------------------------------
  describe('request parameters', () => {
    test('generateBio uses gpt-6-luna, temperature 0.7, reasoning_effort none, max_completion_tokens 500, timeout 30000', async () => {
      axios.post.mockResolvedValue(chatResponse('A professional bio.'));

      await client.generateBio({ given_name: 'Ada' }, { login: 'ada' }, {
        full_name: 'Ada Lovelace',
        current_role_in_company: 'Engineer',
        company_name: 'Acme'
      }, null);

      expect(axios.post).toHaveBeenCalledTimes(1);
      const [url, body, options] = axios.post.mock.calls[0];
      expect(url).toBe('https://api.openai.com/v1/chat/completions');
      expect(body.model).toBe('gpt-6-luna');
      expect(body.temperature).toBe(0.7);
      expect(body.reasoning_effort).toBe('none');
      expect(body.max_completion_tokens).toBe(500);
      expect(body.max_tokens).toBeUndefined();
      expect(options.timeout).toBe(30000);
      expect(options.headers.Authorization).toBe('Bearer test-fake-openai-key-not-real');
    });

    test('generateProjectSummaries uses gpt-6-luna, temperature 0.7, reasoning_effort none, max_completion_tokens 4000, timeout 60000', async () => {
      axios.post.mockResolvedValue(
        chatResponse(
          JSON.stringify([{ repository_name: 'r1', summary: 'Summary one.' }])
        )
      );

      await client.generateProjectSummaries([
        { name: 'r1', url: 'https://github.com/acme/r1' }
      ]);

      const [, body, options] = axios.post.mock.calls[0];
      expect(body.model).toBe('gpt-6-luna');
      expect(body.temperature).toBe(0.7);
      expect(body.reasoning_effort).toBe('none');
      expect(body.max_completion_tokens).toBe(4000);
      expect(body.max_tokens).toBeUndefined();
      expect(options.timeout).toBe(60000);
    });

    test('generateValueProposition uses gpt-6-luna, temperature 0.7, reasoning_effort none, max_completion_tokens 300, timeout 30000', async () => {
      axios.post.mockResolvedValue(chatResponse('A value proposition.'));

      await client.generateValueProposition({
        full_name: 'Ada Lovelace',
        current_role_in_company: 'Engineer',
        target_role_in_company: 'Staff Engineer',
        company_name: 'Acme'
      });

      const [, body, options] = axios.post.mock.calls[0];
      expect(body.model).toBe('gpt-6-luna');
      expect(body.temperature).toBe(0.7);
      expect(body.reasoning_effort).toBe('none');
      expect(body.max_completion_tokens).toBe(300);
      expect(body.max_tokens).toBeUndefined();
      expect(options.timeout).toBe(30000);
    });

    test('all three enrichment operations send reasoning_effort none and max_completion_tokens (not max_tokens)', async () => {
      axios.post.mockResolvedValue(chatResponse('ok'));
      await client.generateBio({}, {}, { full_name: 'Ada' }, null);

      axios.post.mockResolvedValue(
        chatResponse(JSON.stringify([{ repository_name: 'r1', summary: 'S' }]))
      );
      await client.generateProjectSummaries([{ name: 'r1', url: 'https://github.com/acme/r1' }]);

      axios.post.mockResolvedValue(chatResponse('vp'));
      await client.generateValueProposition({
        full_name: 'Ada',
        current_role_in_company: 'Eng',
        company_name: 'Acme'
      });

      expect(axios.post).toHaveBeenCalledTimes(3);
      const limits = [500, 4000, 300];
      axios.post.mock.calls.forEach(([, body], i) => {
        expect(body.model).toBe('gpt-6-luna');
        expect(body.reasoning_effort).toBe('none');
        expect(body.max_completion_tokens).toBe(limits[i]);
        expect(body).not.toHaveProperty('max_tokens');
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Successful extraction / parsing
  // ---------------------------------------------------------------------------
  describe('successful extraction and parsing', () => {
    test('generateBio returns trimmed content', async () => {
      axios.post.mockResolvedValue(chatResponse('  Bio text.  '));
      const bio = await client.generateBio({}, {}, { full_name: 'Ada' }, null);
      expect(bio).toBe('Bio text.');
    });

    test('generateValueProposition returns trimmed content', async () => {
      axios.post.mockResolvedValue(chatResponse('  VP text.  '));
      const vp = await client.generateValueProposition({ full_name: 'Ada' });
      expect(vp).toBe('VP text.');
    });

    test('generateProjectSummaries parses JSON array and maps URLs', async () => {
      axios.post.mockResolvedValue(
        chatResponse(
          JSON.stringify([
            { repository_name: 'r1', summary: 'One' },
            { repository_name: 'r2', summary: 'Two' }
          ])
        )
      );

      const repos = [
        { name: 'r1', url: 'https://github.com/acme/r1' },
        { name: 'r2', html_url: 'https://github.com/acme/r2' }
      ];
      const summaries = await client.generateProjectSummaries(repos);

      expect(summaries).toEqual([
        {
          repository_name: 'r1',
          repository_url: 'https://github.com/acme/r1',
          summary: 'One'
        },
        {
          repository_name: 'r2',
          repository_url: 'https://github.com/acme/r2',
          summary: 'Two'
        }
      ]);
    });

    test('generateProjectSummaries strips markdown-wrapped JSON', async () => {
      axios.post.mockResolvedValue(
        chatResponse(
          '```json\n[{"repository_name":"r1","summary":"Wrapped"}]\n```'
        )
      );

      const summaries = await client.generateProjectSummaries([
        { name: 'r1', url: 'https://github.com/acme/r1' }
      ]);

      expect(summaries).toEqual([
        {
          repository_name: 'r1',
          repository_url: 'https://github.com/acme/r1',
          summary: 'Wrapped'
        }
      ]);
    });

    test('generateProjectSummaries returns [] when repositories empty (no axios call)', async () => {
      const result = await client.generateProjectSummaries([]);
      expect(result).toEqual([]);
      expect(axios.post).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // Empty / malformed
  // ---------------------------------------------------------------------------
  describe('empty and malformed responses', () => {
    test('empty bio content retries then fails after 3 attempts (immediate retries)', async () => {
      axios.post.mockResolvedValue(chatResponse('   '));

      await expect(
        client.generateBio({}, {}, { full_name: 'Ada' }, null)
      ).rejects.toThrow(/Failed to generate bio after 3 attempts/);

      expect(axios.post).toHaveBeenCalledTimes(3);
    });

    test('empty value proposition retries then fails after 3 attempts', async () => {
      axios.post.mockResolvedValue({
        status: 200,
        data: { choices: [{ message: { content: '' } }] }
      });

      await expect(
        client.generateValueProposition({ full_name: 'Ada' })
      ).rejects.toThrow(/Failed to generate value proposition after 3 attempts/);

      expect(axios.post).toHaveBeenCalledTimes(3);
    });

    test('malformed project JSON retries then fails after 3 attempts', async () => {
      axios.post.mockResolvedValue(chatResponse('not-json-at-all'));

      await expect(
        client.generateProjectSummaries([{ name: 'r1' }])
      ).rejects.toThrow(/Failed to generate project summaries after 3 attempts/);

      expect(axios.post).toHaveBeenCalledTimes(3);
    });
  });

  // ---------------------------------------------------------------------------
  // Retry behavior
  // ---------------------------------------------------------------------------
  describe('retry behavior', () => {
    test('HTTP 429 then success: 1s backoff then succeeds (bio)', async () => {
      jest.useFakeTimers();

      axios.post
        .mockRejectedValueOnce(
          axiosError({ status: 429, message: 'Rate limit exceeded' })
        )
        .mockResolvedValueOnce(chatResponse('Recovered bio'));

      const promise = client.generateBio({}, {}, { full_name: 'Ada' }, null);

      await jest.advanceTimersByTimeAsync(1000);
      const bio = await promise;

      expect(bio).toBe('Recovered bio');
      expect(axios.post).toHaveBeenCalledTimes(2);
    });

    test('repeated HTTP 429: delays 1s then 2s, three attempts, then throws (bio)', async () => {
      jest.useFakeTimers();

      axios.post.mockRejectedValue(
        axiosError({ status: 429, message: 'Rate limit exceeded' })
      );

      const promise = client.generateBio({}, {}, { full_name: 'Ada' }, null);
      const expectation = expect(promise).rejects.toThrow(
        /Failed to generate bio after 3 attempts/
      );

      await jest.advanceTimersByTimeAsync(1000);
      await jest.advanceTimersByTimeAsync(2000);
      await expectation;

      expect(axios.post).toHaveBeenCalledTimes(3);
    });

    test('HTTP 400: fail fast after one attempt (bio)', async () => {
      axios.post.mockRejectedValue(
        axiosError({ status: 400, message: 'Invalid request' })
      );

      await expect(
        client.generateBio({}, {}, { full_name: 'Ada' }, null)
      ).rejects.toThrow(/Failed to generate bio: Invalid request/);

      expect(axios.post).toHaveBeenCalledTimes(1);
    });

    test('HTTP 401: fail fast after one attempt (bio)', async () => {
      axios.post.mockRejectedValue(
        axiosError({ status: 401, message: 'Invalid authentication' })
      );

      await expect(
        client.generateBio({}, {}, { full_name: 'Ada' }, null)
      ).rejects.toThrow(/Failed to generate bio: Invalid authentication/);

      expect(axios.post).toHaveBeenCalledTimes(1);
    });

    test('HTTP 403: fail fast after one attempt (value proposition)', async () => {
      axios.post.mockRejectedValue(
        axiosError({ status: 403, message: 'Forbidden' })
      );

      await expect(
        client.generateValueProposition({ full_name: 'Ada' })
      ).rejects.toThrow(/Failed to generate value proposition: Forbidden/);

      expect(axios.post).toHaveBeenCalledTimes(1);
    });

    test('HTTP 404: fail fast after one attempt (project summaries)', async () => {
      axios.post.mockRejectedValue(
        axiosError({ status: 404, message: 'Not found' })
      );

      await expect(
        client.generateProjectSummaries([{ name: 'r1' }])
      ).rejects.toThrow(/Failed to generate project summaries: Not found/);

      expect(axios.post).toHaveBeenCalledTimes(1);
    });

    test('billing code credit_balance_exhausted: fail fast, one attempt', async () => {
      axios.post.mockRejectedValue(
        axiosError({
          status: 429,
          message: 'You exceeded your current quota',
          providerCode: 'credit_balance_exhausted'
        })
      );

      await expect(
        client.generateBio({}, {}, { full_name: 'Ada' }, null)
      ).rejects.toThrow(/Failed to generate bio: You exceeded your current quota/);

      expect(axios.post).toHaveBeenCalledTimes(1);
    });

    test('structured insufficient_quota code: fail fast, one attempt', async () => {
      axios.post.mockRejectedValue(
        axiosError({
          status: 429,
          message: 'insufficient_quota',
          providerCode: 'insufficient_quota'
        })
      );

      await expect(
        client.generateValueProposition({ full_name: 'Ada' })
      ).rejects.toThrow(/Failed to generate value proposition/);

      expect(axios.post).toHaveBeenCalledTimes(1);
    });

    test('organization_spend_limit_exceeded: fail fast, one attempt', async () => {
      axios.post.mockRejectedValue(
        axiosError({
          status: 429,
          message: 'Spend limit reached',
          providerCode: 'organization_spend_limit_exceeded'
        })
      );

      await expect(
        client.generateProjectSummaries([{ name: 'r1' }])
      ).rejects.toThrow(/Failed to generate project summaries/);

      expect(axios.post).toHaveBeenCalledTimes(1);
    });

    test('ambiguous quota message without code: unclassified immediate retries (3 attempts)', async () => {
      axios.post.mockRejectedValue(
        axiosError({ status: 500, message: 'quota check failed temporarily' })
      );

      await expect(
        client.generateBio({}, {}, { full_name: 'Ada' }, null)
      ).rejects.toThrow(/Failed to generate bio after 3 attempts/);

      expect(axios.post).toHaveBeenCalledTimes(3);
    });

    test('temporary HTTP 429 then success on second attempt (bio)', async () => {
      jest.useFakeTimers();

      axios.post
        .mockRejectedValueOnce(
          axiosError({ status: 429, message: 'Rate limit exceeded' })
        )
        .mockResolvedValueOnce(chatResponse('Recovered after rate limit'));

      const promise = client.generateBio({}, {}, { full_name: 'Ada' }, null);
      await jest.advanceTimersByTimeAsync(1000);
      const bio = await promise;

      expect(bio).toBe('Recovered after rate limit');
      expect(axios.post).toHaveBeenCalledTimes(2);
    });

    test('HTTP 408 then success on second attempt (immediate retry)', async () => {
      axios.post
        .mockRejectedValueOnce(
          axiosError({ status: 408, message: 'Request timeout' })
        )
        .mockResolvedValueOnce(chatResponse('Recovered after 408'));

      const bio = await client.generateBio({}, {}, { full_name: 'Ada' }, null);

      expect(bio).toBe('Recovered after 408');
      expect(axios.post).toHaveBeenCalledTimes(2);
    });

    test('HTTP 500 then success on third attempt (project summaries)', async () => {
      axios.post
        .mockRejectedValueOnce(
          axiosError({ status: 500, message: 'Internal server error' })
        )
        .mockRejectedValueOnce(
          axiosError({ status: 502, message: 'Bad gateway' })
        )
        .mockResolvedValueOnce(
          chatResponse(JSON.stringify([{ repository_name: 'r1', summary: 'Ok' }]))
        );

      const summaries = await client.generateProjectSummaries([{ name: 'r1' }]);

      expect(summaries).toEqual([
        { repository_name: 'r1', repository_url: null, summary: 'Ok' }
      ]);
      expect(axios.post).toHaveBeenCalledTimes(3);
    });

    test('HTTP 500: immediate retries, three attempts, then throws', async () => {
      axios.post.mockRejectedValue(
        axiosError({ status: 500, message: 'Internal server error' })
      );

      await expect(
        client.generateProjectSummaries([{ name: 'r1' }])
      ).rejects.toThrow(/Failed to generate project summaries after 3 attempts/);

      expect(axios.post).toHaveBeenCalledTimes(3);
    });

    test('Axios timeout: immediate retries, three attempts, then throws', async () => {
      axios.post.mockRejectedValue(
        axiosError({ message: 'timeout of 30000ms exceeded', code: 'ECONNABORTED' })
      );

      await expect(
        client.generateBio({}, {}, { full_name: 'Ada' }, null)
      ).rejects.toThrow(/Failed to generate bio after 3 attempts/);

      expect(axios.post).toHaveBeenCalledTimes(3);
    });

    test('empty bio still retries up to three attempts', async () => {
      axios.post.mockResolvedValue(chatResponse('   '));

      await expect(
        client.generateBio({}, {}, { full_name: 'Ada' }, null)
      ).rejects.toThrow(/Failed to generate bio after 3 attempts/);

      expect(axios.post).toHaveBeenCalledTimes(3);
    });

    test('malformed project JSON still retries up to three attempts', async () => {
      axios.post.mockResolvedValue(chatResponse('not-json-at-all'));

      await expect(
        client.generateProjectSummaries([{ name: 'r1' }])
      ).rejects.toThrow(/Failed to generate project summaries after 3 attempts/);

      expect(axios.post).toHaveBeenCalledTimes(3);
    });

    test('no delay after final 429 attempt (only 1s + 2s total explicit wait)', async () => {
      jest.useFakeTimers();
      const setTimeoutSpy = jest.spyOn(global, 'setTimeout');

      axios.post.mockRejectedValue(
        axiosError({ status: 429, message: 'Rate limit exceeded' })
      );

      const promise = client.generateBio({}, {}, { full_name: 'Ada' }, null);
      const expectation = expect(promise).rejects.toThrow(/after 3 attempts/);

      await jest.advanceTimersByTimeAsync(1000);
      await jest.advanceTimersByTimeAsync(2000);
      await expectation;

      const delayDurations = setTimeoutSpy.mock.calls
        .map((call) => call[1])
        .filter((ms) => typeof ms === 'number' && (ms === 1000 || ms === 2000));

      expect(delayDurations).toEqual([1000, 2000]);
      setTimeoutSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // Missing API key
  // ---------------------------------------------------------------------------
  describe('missing API key', () => {
    test('generateBio throws when API key missing', async () => {
      const originalKey = client.apiKey;
      client.apiKey = null;

      await expect(
        client.generateBio({}, {}, { full_name: 'Ada' }, null)
      ).rejects.toThrow('OpenAI API key not configured');

      expect(axios.post).not.toHaveBeenCalled();
      client.apiKey = originalKey;
    });

    test('generateProjectSummaries throws when API key missing', async () => {
      client.apiKey = null;

      await expect(
        client.generateProjectSummaries([{ name: 'r1' }])
      ).rejects.toThrow('OpenAI API key not configured');

      expect(axios.post).not.toHaveBeenCalled();
    });

    test('generateValueProposition throws when API key missing', async () => {
      client.apiKey = null;

      await expect(
        client.generateValueProposition({ full_name: 'Ada' })
      ).rejects.toThrow('OpenAI API key not configured');

      expect(axios.post).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // parseProjectSummaries helpers (via generate + direct)
  // ---------------------------------------------------------------------------
  describe('parseProjectSummaries edge characterization', () => {
    test('filters items missing name or summary; documents URL match quirk for name-only items', async () => {
      axios.post.mockResolvedValue(
        chatResponse(
          JSON.stringify([
            { repository_name: 'r1', summary: 'Keep' },
            { repository_name: 'r2' },
            { summary: 'No name' },
            { name: 'r3', description: 'Via aliases' }
          ])
        )
      );

      const summaries = await client.generateProjectSummaries([
        { name: 'r1', url: 'https://github.com/acme/r1' },
        { name: 'r3', url: 'https://github.com/acme/r3' }
      ]);

      // Current parseProjectSummaries URL lookup compares r.name/r.full_name to item.repository_name
      // (not the coalesced name). When item.repository_name is undefined, `r.full_name === undefined`
      // is true for repos without full_name, so find() returns the FIRST such repo — here r1's URL.
      expect(summaries).toEqual([
        {
          repository_name: 'r1',
          repository_url: 'https://github.com/acme/r1',
          summary: 'Keep'
        },
        {
          repository_name: 'r3',
          repository_url: 'https://github.com/acme/r1',
          summary: 'Via aliases'
        }
      ]);
    });
  });
});

