/**
 * AIQueryGenerator regression baseline — mocked only.
 * No real OpenAI, no real PostgreSQL, no external HTTP beyond mocked axios.
 */

jest.mock('axios');
jest.mock('../../config', () => ({
  openai: { apiKey: 'test-fake-openai-key-not-real' },
  databaseUrl: undefined
}));

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const AIQueryGenerator = require('../../infrastructure/AIQueryGenerator');
const {
  PROMPT_SAMPLE_REQUEST,
  ASSESSMENT_FETCH_POLICY,
  COURSE_BUILDER_SUBMIT_FEEDBACK,
  CONTENT_STUDIO_POST_PUBLISH
} = require('../fixtures/aiQueryGenerator/phase31-envelopes');

describe('AIQueryGenerator regression', () => {
  let generator;
  let existsSpy;
  let readSpy;

  const fakeSqlSchema = 'CREATE TABLE companies (id uuid, passing_grade integer, max_attempts integer);';
  const fakeJsonSchema = JSON.stringify({
    migrationFile: { database: { tables: [{ name: 'companies' }] } }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    AIQueryGenerator._resetSchemaCachesForTests();
    generator = new AIQueryGenerator();

    existsSpy = jest.spyOn(fs, 'existsSync').mockImplementation((p) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.includes('directory-migration.json')) return true;
      if (s.includes('001_initial_schema.sql')) return false;
      return false;
    });
    readSpy = jest.spyOn(fs, 'readFileSync').mockImplementation((p, enc) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.includes('directory-migration.json')) return fakeJsonSchema;
      if (s.includes('001_initial_schema.sql')) {
        const err = new Error('ENOENT');
        err.code = 'ENOENT';
        throw err;
      }
      return fs.ReadStream ? '' : '';
    });
  });

  afterEach(() => {
    existsSpy.mockRestore();
    readSpy.mockRestore();
    AIQueryGenerator._resetSchemaCachesForTests();
  });

  function chatResponse(content) {
    return {
      status: 200,
      statusText: 'OK',
      data: {
        choices: [{ message: { content } }]
      }
    };
  }

  // -------------------------------------------------------------------------
  // Schema loading
  // -------------------------------------------------------------------------
  describe('schema loading', () => {
    test('loadMigrationFiles returns empty string when SQL migration missing', () => {
      const content = generator.loadMigrationFiles();
      expect(content).toBe('');
    });

    test('loadMigrationJson returns JSON string when directory-migration.json exists', () => {
      const content = generator.loadMigrationJson();
      expect(content).toContain('companies');
      expect(() => JSON.parse(content)).not.toThrow();
    });

    test('loadMigrationJson returns empty string when no path exists', () => {
      existsSpy.mockReturnValue(false);
      expect(generator.loadMigrationJson()).toBe('');
    });

    test('successful JSON migration load is cached (single filesystem read)', () => {
      AIQueryGenerator._resetSchemaCachesForTests();
      const g = new AIQueryGenerator();
      const first = g.loadMigrationJson();
      const second = g.loadMigrationJson();
      expect(first).toBe(fakeJsonSchema);
      expect(second).toBe(fakeJsonSchema);
      const jsonReads = readSpy.mock.calls.filter(([p]) =>
        String(p).replace(/\\/g, '/').includes('directory-migration.json')
      );
      expect(jsonReads.length).toBe(1);
    });

    test('failed SQL migration reads are not cached (retries filesystem)', () => {
      AIQueryGenerator._resetSchemaCachesForTests();
      const g = new AIQueryGenerator();
      expect(g.loadMigrationFiles()).toBe('');
      expect(g.loadMigrationFiles()).toBe('');
      const sqlReads = readSpy.mock.calls.filter(([p]) =>
        String(p).replace(/\\/g, '/').includes('001_initial_schema.sql')
      );
      expect(sqlReads.length).toBeGreaterThanOrEqual(2);
    });

    test('successful SQL migration load is cached', () => {
      AIQueryGenerator._resetSchemaCachesForTests();
      readSpy.mockImplementation((p) => {
        const s = String(p).replace(/\\/g, '/');
        if (s.includes('001_initial_schema.sql')) return fakeSqlSchema;
        if (s.includes('directory-migration.json')) return fakeJsonSchema;
        throw new Error('unexpected path ' + p);
      });
      const g = new AIQueryGenerator();
      expect(g.loadMigrationFiles()).toBe(fakeSqlSchema);
      expect(g.loadMigrationFiles()).toBe(fakeSqlSchema);
      const sqlReads = readSpy.mock.calls.filter(([p]) =>
        String(p).replace(/\\/g, '/').includes('001_initial_schema.sql')
      );
      expect(sqlReads.length).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // Prompt builders + business rules + sizes
  // -------------------------------------------------------------------------
  describe('prompt builders', () => {
    const migrationSql = fakeSqlSchema;
    const { payload, response, requester_service } = PROMPT_SAMPLE_REQUEST;

    test('buildPrompt includes SELECT-only task, business rules, and request JSON', () => {
      const prompt = generator.buildPrompt(payload, response, requester_service, migrationSql);
      expect(prompt).toContain('SELECT-only');
      expect(prompt).toContain('SELECT only');
      expect(prompt).toContain('BUSINESS RULES:');
      expect(prompt).toContain('passing_grade → passing_grade');
      expect(prompt).toContain('max_test_attempts → max_attempts');
      expect(prompt).toContain(requester_service);
      expect(prompt).toContain('fetch-policy');
      expect(prompt).toContain(fakeJsonSchema);
    });

    test('buildBatchPrompt includes cursor pagination instructions', () => {
      const prompt = generator.buildBatchPrompt(
        { type: 'batch', cursor: null },
        { companies: [] },
        'LearningAnalytics',
        migrationSql,
        null,
        1000
      );
      expect(prompt).toContain('BATCH PAGINATION');
      expect(prompt).toContain('page_size=1000');
      expect(prompt).toContain('null (first page)');
      expect(prompt).toContain('ORDER BY id ASC');
    });

    test('buildBatchPrompt with cursor references WHERE id > cursor', () => {
      const prompt = generator.buildBatchPrompt(
        { type: 'batch', cursor: 'cursor-abc' },
        { companies: [] },
        'LearningAnalytics',
        migrationSql,
        'cursor-abc',
        500
      );
      expect(prompt).toContain('cursor-abc');
      expect(prompt).toContain('page_size=500');
      expect(prompt).toMatch(/WHERE id >/);
    });

    test('buildCountPrompt requires simple SELECT COUNT(*)', () => {
      const prompt = generator.buildCountPrompt(
        { type: 'batch' },
        { companies: [] },
        'LearningAnalytics',
        migrationSql
      );
      expect(prompt).toContain('SELECT COUNT');
      expect(prompt).toContain('No nested aggregates');
      expect(prompt).toContain('BUSINESS RULES:');
    });

    test('optimized prompts preserve all business-rule mapping lines', () => {
      const rules = generator.getBusinessRules();
      const requiredSnippets = [
        'user_id → employee_id',
        'learner_id → employee_id',
        'max_test_attempts → max_attempts',
        'passing_grade → passing_grade',
        'exercises_limit → exercises_limited',
        'DECISION_MAKER',
        'DEPARTMENT_MANAGER',
        'TEAM_MANAGER',
        'json_agg',
        'array_agg',
        'COALESCE',
        'hierarchy'
      ];
      for (const s of requiredSnippets) {
        expect(rules).toContain(s);
      }
    });

    test('getBusinessRules documents field mappings used by peers', () => {
      const rules = generator.getBusinessRules();
      expect(rules).toContain('user_id → employee_id');
      expect(rules).toContain('passing_grade');
      expect(rules).toContain('exercises_limit → exercises_limited');
      expect(rules).toContain('Hierarchy Queries');
    });

    test('captures optimized prompt character/byte sizes vs Phase 32 originals (identical fixtures)', () => {
      // Phase 32 baseline sizes with the same fakeSql + fakeJson fixtures
      const ORIGINAL = {
        assessment_fetch_policy: 4219,
        course_builder_submit_feedback: 4432,
        content_studio_post_publish: 4139,
        prompt_sample_request: 4330,
        learning_analytics_batch: 4024,
        learning_analytics_count: 4017
      };

      const sizes = {};
      const bytes = {};
      const cases = [
        ['assessment_fetch_policy', ASSESSMENT_FETCH_POLICY],
        ['course_builder_submit_feedback', COURSE_BUILDER_SUBMIT_FEEDBACK],
        ['content_studio_post_publish', CONTENT_STUDIO_POST_PUBLISH],
        ['prompt_sample_request', PROMPT_SAMPLE_REQUEST]
      ];

      for (const [name, env] of cases) {
        const p = generator.buildPrompt(env.payload, env.response, env.requester_service, migrationSql);
        sizes[name] = p.length;
        bytes[name] = Buffer.byteLength(p, 'utf8');
        expect(p.length).toBeGreaterThan(500);
        expect(p.length).toBeLessThan(ORIGINAL[name]);
      }

      const batch = generator.buildBatchPrompt(
        { type: 'batch', cursor: null },
        { companies: [] },
        'LearningAnalytics',
        migrationSql,
        null,
        1000
      );
      sizes.learning_analytics_batch = batch.length;
      bytes.learning_analytics_batch = Buffer.byteLength(batch, 'utf8');
      expect(batch.length).toBeLessThan(ORIGINAL.learning_analytics_batch);

      const count = generator.buildCountPrompt(
        { type: 'batch' },
        { companies: [] },
        'LearningAnalytics',
        migrationSql
      );
      sizes.learning_analytics_count = count.length;
      bytes.learning_analytics_count = Buffer.byteLength(count, 'utf8');
      expect(count.length).toBeLessThan(ORIGINAL.learning_analytics_count);

      // eslint-disable-next-line no-console
      console.log('[AIQueryGenerator regression] optimized prompt sizes:', JSON.stringify({ chars: sizes, bytes }, null, 2));

      expect(sizes.assessment_fetch_policy).toBe(3813);
      expect(sizes.course_builder_submit_feedback).toBe(4026);
      expect(sizes.content_studio_post_publish).toBe(3733);
      expect(sizes.prompt_sample_request).toBe(3924);
      expect(sizes.learning_analytics_batch).toBe(3537);
      expect(sizes.learning_analytics_count).toBe(3483);
    });

    test('getBusinessRules caches static string across calls', () => {
      const a = generator.getBusinessRules();
      const b = generator.getBusinessRules();
      expect(a).toBe(b);
      expect(a).toContain('BUSINESS RULES:');
    });
  });

  // -------------------------------------------------------------------------
  // SQL extraction + validation (SELECT-only safety)
  // -------------------------------------------------------------------------
  describe('extractSQL', () => {
    test('strips markdown fences and keeps SELECT body', () => {
      const sql = generator.extractSQL('```sql\nSELECT id FROM companies;\n```');
      expect(sql.toUpperCase().startsWith('SELECT')).toBe(true);
      expect(sql.endsWith(';')).toBe(true);
    });

    test('extracts first SELECT...; from explanatory text', () => {
      const sql = generator.extractSQL('Here is the query:\nSELECT a FROM t WHERE id = $1;\nThanks');
      expect(sql).toMatch(/^SELECT/i);
      expect(sql).toContain('$1');
    });

    test('appends semicolon when missing', () => {
      const sql = generator.extractSQL('SELECT 1');
      expect(sql.endsWith(';')).toBe(true);
    });
  });

  describe('validateSQL SELECT-only characterization', () => {
    test('accepts parameterized SELECT', () => {
      expect(generator.validateSQL('SELECT passing_grade, max_attempts FROM companies WHERE id = $1;')).toBe(true);
    });

    test('rejects INSERT', () => {
      expect(generator.validateSQL('INSERT INTO feedback (rating) VALUES (5);')).toBe(false);
    });

    test('rejects UPDATE', () => {
      expect(generator.validateSQL("UPDATE courses SET status = 'archived' WHERE id = $1;")).toBe(false);
    });

    test('rejects DELETE', () => {
      expect(generator.validateSQL('DELETE FROM employees WHERE id = $1;')).toBe(false);
    });

    test('rejects DROP / TRUNCATE / ALTER / CREATE', () => {
      expect(generator.validateSQL('DROP TABLE employees;')).toBe(false);
      expect(generator.validateSQL('TRUNCATE TABLE employees;')).toBe(false);
      expect(generator.validateSQL('ALTER TABLE employees ADD COLUMN x int;')).toBe(false);
      expect(generator.validateSQL('CREATE TABLE x (id int);')).toBe(false);
    });

    test('does not false-positive on created_at column name', () => {
      expect(
        generator.validateSQL('SELECT id, created_at, updated_at FROM companies WHERE id = $1;')
      ).toBe(true);
    });

    test('documents weakness: non-SELECT without dangerous keywords still fails startswith check only', () => {
      expect(generator.validateSQL('WITH x AS (SELECT 1) SELECT * FROM x;')).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // generateQuery / generateBatchQuery / generateCountQuery (mocked axios)
  // -------------------------------------------------------------------------
  describe('generateQuery', () => {
    test('uses gpt-6-luna, temperature 0.3, reasoning_effort none, max_completion_tokens 2000, timeout 30000', async () => {
      axios.post.mockResolvedValue(chatResponse('SELECT passing_grade, max_attempts FROM companies WHERE id = $1;'));

      const sql = await generator.generateQuery(
        ASSESSMENT_FETCH_POLICY.payload,
        ASSESSMENT_FETCH_POLICY.response,
        ASSESSMENT_FETCH_POLICY.requester_service
      );

      expect(sql.toUpperCase()).toContain('SELECT');
      expect(axios.post).toHaveBeenCalledTimes(1);
      const [url, body, opts] = axios.post.mock.calls[0];
      expect(url).toBe('https://api.openai.com/v1/chat/completions');
      expect(body.model).toBe('gpt-6-luna');
      expect(body.temperature).toBe(0.3);
      expect(body.reasoning_effort).toBe('none');
      expect(body.max_completion_tokens).toBe(2000);
      expect(body.max_tokens).toBeUndefined();
      expect(opts.timeout).toBe(30000);
      expect(opts.headers.Authorization).toBe('Bearer test-fake-openai-key-not-real');
      expect(body.messages[0].content).toContain('fetch-policy');
    });

    test('throws on empty provider content (no retry)', async () => {
      axios.post.mockResolvedValue(chatResponse(''));
      await expect(
        generator.generateQuery({ a: 1 }, { answer: '' }, 'assessment-service')
      ).rejects.toThrow(/Failed to generate SQL query/);
      expect(axios.post).toHaveBeenCalledTimes(1);
    });

    test('throws on malformed provider payload without choices (no retry)', async () => {
      axios.post.mockResolvedValue({ status: 200, data: {} });
      await expect(
        generator.generateQuery({ a: 1 }, { answer: '' }, 'assessment-service')
      ).rejects.toThrow(/Failed to generate SQL query/);
      expect(axios.post).toHaveBeenCalledTimes(1);
    });

    test('throws on provider HTTP failure without retry', async () => {
      const err = new Error('Request failed');
      err.response = { status: 500, statusText: 'ERR', data: { error: { message: 'boom' } } };
      axios.post.mockRejectedValue(err);
      await expect(
        generator.generateQuery({ a: 1 }, { answer: '' }, 'assessment-service')
      ).rejects.toThrow(/Failed to generate SQL query/);
      expect(axios.post).toHaveBeenCalledTimes(1);
    });

    test('throws when API key missing', async () => {
      const bare = Object.create(AIQueryGenerator.prototype);
      bare.apiKey = null;
      bare.baseUrl = 'https://api.openai.com/v1';
      await expect(bare.generateQuery({}, {}, 'x')).rejects.toThrow(/OPENAI_API_KEY/);
      expect(axios.post).not.toHaveBeenCalled();
    });
  });

  describe('generateBatchQuery', () => {
    test('uses gpt-6-luna, max_completion_tokens 2000, reasoning_effort none; no retry on failure', async () => {
      axios.post.mockResolvedValue(chatResponse('SELECT id FROM companies ORDER BY id ASC LIMIT 1000;'));
      const sql = await generator.generateBatchQuery(
        { type: 'batch' },
        { companies: [] },
        'LearningAnalytics',
        null,
        1000
      );
      expect(sql.toUpperCase()).toContain('SELECT');
      const [, body, opts] = axios.post.mock.calls[0];
      expect(body.model).toBe('gpt-6-luna');
      expect(body.reasoning_effort).toBe('none');
      expect(body.max_completion_tokens).toBe(2000);
      expect(body.max_tokens).toBeUndefined();
      expect(opts.timeout).toBe(30000);
    });

    test('provider failure does not retry', async () => {
      axios.post.mockRejectedValue(new Error('network'));
      await expect(
        generator.generateBatchQuery({ type: 'batch' }, {}, 'LearningAnalytics', null, 1000)
      ).rejects.toThrow(/Failed to generate batch SQL query/);
      expect(axios.post).toHaveBeenCalledTimes(1);
    });
  });

  describe('generateCountQuery', () => {
    test('uses gpt-6-luna, max_completion_tokens 1000, reasoning_effort none, timeout 30000', async () => {
      axios.post.mockResolvedValue(chatResponse('SELECT COUNT(*) FROM companies;'));
      const sql = await generator.generateCountQuery({ type: 'batch' }, {}, 'LearningAnalytics');
      expect(sql.toUpperCase()).toContain('SELECT');
      const [, body, opts] = axios.post.mock.calls[0];
      expect(body.model).toBe('gpt-6-luna');
      expect(body.reasoning_effort).toBe('none');
      expect(body.max_completion_tokens).toBe(1000);
      expect(body.max_tokens).toBeUndefined();
      expect(opts.timeout).toBe(30000);
    });

    test('empty content fails without retry', async () => {
      axios.post.mockResolvedValue(chatResponse('   '));
      await expect(
        generator.generateCountQuery({ type: 'batch' }, {}, 'LearningAnalytics')
      ).rejects.toThrow(/Failed to generate COUNT query/);
      expect(axios.post).toHaveBeenCalledTimes(1);
    });
  });
});
